-- supabase/migrations/20261217234500_registration_orders.sql
-- =============================================================================
-- Migrace: tabulka registration_orders + tabulka stripe_webhook_events
-- pro platební tok registrace (Edge Functions registration-order a stripe-webhook).
--
-- Migrace je IDEMPOTENTNÍ – lze ji spustit opakovaně, a to jak na čisté DB,
-- tak na DB, kde už registration_orders existuje (i ve starším návrhu
-- se sloupci form_data / amount_minor / payment_ref a status jako enum).
--
-- Spuštění:  supabase db push
--        nebo vložit celý obsah do Supabase Studio -> SQL Editor -> Run.
-- =============================================================================

-- gen_random_uuid() je v PG 13+ vestavěné; pro jistotu zajistíme pgcrypto.
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1) Nová tabulka (vytvoří se jen pokud ještě neexistuje)
-- -----------------------------------------------------------------------------
create table if not exists public.registration_orders (
  id                       uuid primary key default gen_random_uuid(),
  status                   text not null default 'draft',
  payload                  jsonb,
  students                 jsonb,
  total_minor              integer,
  currency                 text default 'czk',
  stripe_payment_intent_id text,
  paid_at                  timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2) Doplnění sloupců, pokud tabulka už existovala bez nich
-- -----------------------------------------------------------------------------
alter table public.registration_orders add column if not exists payload                  jsonb;
alter table public.registration_orders add column if not exists students                 jsonb;
alter table public.registration_orders add column if not exists total_minor              integer;
alter table public.registration_orders add column if not exists currency                 text default 'czk';
alter table public.registration_orders add column if not exists stripe_payment_intent_id text;
alter table public.registration_orders add column if not exists paid_at                  timestamptz;
alter table public.registration_orders add column if not exists created_at               timestamptz not null default now();
alter table public.registration_orders add column if not exists updated_at               timestamptz not null default now();

-- Výchozí stav 'draft' i pro existující tabulku
alter table public.registration_orders alter column status set default 'draft';

-- -----------------------------------------------------------------------------
-- 3) Kompatibilita se starším návrhem tabulky
--    Starší návrh (Generate_Payment_Token.sql) měl povinné sloupce
--    contact_phone a target_role. Funkce registration-order při akci "draft"
--    vkládá jen status + payload, takže NOT NULL bez defaultu by insert shodil
--    (pravděpodobná příčina HTTP 500). Proto u nich NOT NULL zrušíme.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'registration_orders'
      and column_name = 'contact_phone' and is_nullable = 'NO'
  ) then
    alter table public.registration_orders alter column contact_phone drop not null;
    raise notice 'registration_orders.contact_phone: zrušeno NOT NULL';
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'registration_orders'
      and column_name = 'target_role' and is_nullable = 'NO'
  ) then
    alter table public.registration_orders alter column target_role drop not null;
    raise notice 'registration_orders.target_role: zrušeno NOT NULL';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 4) Povolené stavy
--    Pokud je status typu text -> CHECK constraint.
--    Pokud je status enum (starší návrh) -> doplníme chybějící hodnoty enumu.
-- -----------------------------------------------------------------------------
do $$
declare
  v_type text;
begin
  select c.data_type || ':' || c.udt_name
    into v_type
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name = 'registration_orders'
     and c.column_name = 'status';

  if v_type like 'USER-DEFINED:%' then
    -- status je enum: přidáme hodnoty, které webhook potřebuje
    execute format('alter type %s add value if not exists %L',
                   split_part(v_type, ':', 2), 'payment_failed');
    execute format('alter type %s add value if not exists %L',
                   split_part(v_type, ':', 2), 'canceled');
  else
    -- status je text: (znovu) nastavíme CHECK
    alter table public.registration_orders
      drop constraint if exists registration_orders_status_check;

    -- token_issued a expired jsou ze staršího návrhu – ponechány, aby migrace
    -- nespadla na existujících datech.
    alter table public.registration_orders
      add constraint registration_orders_status_check
      check (status in (
        'draft', 'otp_verified', 'payment_pending', 'paid',
        'payment_failed', 'canceled',
        'token_issued', 'expired'
      ));
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5) Unikátnost + index na stripe_payment_intent_id
--    (UNIQUE zároveň vytváří index, webhook podle něj objednávku hledá)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.registration_orders'::regclass
       and contype = 'u'
       and conkey = array[
             (select attnum from pg_attribute
               where attrelid = 'public.registration_orders'::regclass
                 and attname = 'stripe_payment_intent_id')
           ]::smallint[]
  ) then
    alter table public.registration_orders
      add constraint registration_orders_stripe_payment_intent_id_key
      unique (stripe_payment_intent_id);
  end if;
end $$;

create index if not exists registration_orders_stripe_payment_intent_id_idx
  on public.registration_orders (stripe_payment_intent_id);

create index if not exists registration_orders_status_idx
  on public.registration_orders (status);

-- -----------------------------------------------------------------------------
-- 6) Automatická aktualizace updated_at
-- -----------------------------------------------------------------------------
create or replace function public.registration_orders_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists registration_orders_set_updated_at on public.registration_orders;
create trigger registration_orders_set_updated_at
  before update on public.registration_orders
  for each row
  execute function public.registration_orders_set_updated_at();
-- Pozn.: na PostgreSQL starším než 14 použij místo "execute function"
--        "execute procedure" (Supabase dnes používá PG 15/17).

-- -----------------------------------------------------------------------------
-- 7) RLS: zapnuto, žádné veřejné politiky => přístup má jen service_role
--    (Edge Functions). anon ani authenticated se k tabulce nedostanou.
-- -----------------------------------------------------------------------------
alter table public.registration_orders enable row level security;
revoke all on public.registration_orders from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 8) Tabulka zpracovaných Stripe událostí (idempotence webhooku)
-- -----------------------------------------------------------------------------
create table if not exists public.stripe_webhook_events (
  id           text primary key,              -- Stripe event id (evt_...)
  type         text not null,                 -- např. payment_intent.succeeded
  livemode     boolean,
  processed_at timestamptz not null default now()
);

alter table public.stripe_webhook_events enable row level security;
revoke all on public.stripe_webhook_events from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 9) Kontrola po migraci (volitelné, jen pro informaci v SQL Editoru)
-- -----------------------------------------------------------------------------
-- select column_name, data_type, is_nullable, column_default
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'registration_orders'
--  order by ordinal_position;
