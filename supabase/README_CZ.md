# Aetherium Core LMS – backend plateb registrace

Tento balíček obsahuje backend pro platební tok registrace:
**draft → otp_verified → payment_pending → paid** (případně **payment_failed**).

> Pozn.: Soubory byly připraveny bez přístupu k tvému Supabase projektu a Stripe účtu.
> Nic nebylo nasazeno ani změněno v živém projektu – nasazení provedeš podle kroků níže.

## Obsah

```
supabase/
├── functions/
│   ├── registration-order/index.ts   # upravená funkce (draft / otp / confirm)
│   └── stripe-webhook/index.ts       # NOVÁ funkce – zpracování událostí ze Stripe
├── migrations/
│   └── 20261217234500_registration_orders.sql   # tabulky registration_orders + stripe_webhook_events
└── config.toml.snippet               # verify_jwt = false pro obě funkce
README_CZ.md
```

Zkopíruj soubory do svého projektu `~/Documents/Projekty_Podnikání/LMS` se stejnou strukturou
(před přepsáním si zazálohuj původní `supabase/functions/registration-order/index.ts`).

## Kontrakt s frontendem (nezměněn)

| akce      | požadavek                    | odpověď                          |
|-----------|------------------------------|----------------------------------|
| `draft`   | `{ action, values }`         | `{ orderId }`                    |
| `otp`     | `{ action, orderId, code }`  | `{ ok: true }`                   |
| `confirm` | `{ action, orderId, students }` | `{ client_secret, total_minor }` |

Chyby mají tvar `{ error: "..." }` a odpovídající HTTP status (400, 404, 405, 409, 500).

## Co se změnilo oproti původní funkci

- `Deno.serve` místo `serve` ze std@0.168.0 (CORS beze změny).
- Kontrolují se **všechny** chyby ze Supabase; chyba DB se vrátí s čitelnou zprávou
  (např. chybějící sloupec), takže v odpovědi uvidíš skutečnou příčinu HTTP 500.
- Validace vstupů: JSON, `orderId` musí být UUID, `students` neprázdné pole (max. 1000).
- Kontrola přechodů stavů:
  - `otp` jen ze stavu `draft` (opakované OTP u `otp_verified` vrátí `ok: true`),
  - `confirm` jen z `otp_verified`; pokud je objednávka už `payment_pending`
    (nebo `payment_failed`), vrátí se **stejný** `client_secret` existujícího PaymentIntentu,
    a pokud se změnil počet studentů, upraví se částka PaymentIntentu.
  - `paid` / `canceled` / `draft` při `confirm` → 409.
- `total_minor` musí být > 0; cena za studenta z env `PRICE_PER_STUDENT_MINOR` (výchozí 10000 = 100 Kč).
- Seznam `students` se ukládá do DB (sloupec `students`).
- Stripe `idempotencyKey` proti duplicitním PaymentIntentům; `receipt_email`, pokud payload obsahuje e-mail.
- Chybějící `STRIPE_SECRET_KEY` → jasná chyba.
- **OTP je stále jen zástupná kontrola** (kód ≥ 4 znaky) – jasně označeno TODO v kódu.

---

## Krok 1 – Databáze (migrace)

**Varianta A – Supabase CLI** (v kořeni projektu, projekt musí být nalinkovaný `supabase link`):

```bash
supabase db push
```

**Varianta B – SQL Editor ve Studiu:** otevři `supabase/migrations/20261217234500_registration_orders.sql`,
zkopíruj celý obsah do **Supabase Studio → SQL Editor → New query → Run**.

Migrace je idempotentní (lze spustit opakovaně). Vytvoří/doplní:
- `registration_orders`: `id, status, payload, students, total_minor, currency, stripe_payment_intent_id (unique), paid_at, created_at, updated_at` + trigger `updated_at`,
- RLS zapnuté, bez veřejných politik (přístup jen service_role),
- `stripe_webhook_events` pro idempotenci webhooku.

**Důležité – možná příčina současného HTTP 500 u `draft`:** starší návrh tabulky
(`Generate_Payment_Token.sql`) používá sloupce `form_data`, `amount_minor`, `payment_ref`
a má povinné `contact_phone` a `target_role`. Pokud živá tabulka vypadá takto, insert
`{ status: 'draft', payload: ... }` selže. Migrace proto doplní chybějící sloupce a u
`contact_phone` / `target_role` zruší NOT NULL (pokud existují).

Nejdřív si můžeš ověřit skutečný stav tabulky v SQL Editoru:

```sql
select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public' and table_name = 'registration_orders'
 order by ordinal_position;
```

A přesnou chybu posledního volání zjistíš v **Studio → Edge Functions → registration-order → Logs**
(původní funkce loguje chybu přes `console.error`).

## Krok 2 – Secrets

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_...
supabase secrets set PRICE_PER_STUDENT_MINOR=10000
# STRIPE_WEBHOOK_SECRET nastavíš až po vytvoření webhooku ve Stripe (krok 4)
supabase secrets list
```

`SUPABASE_URL` a `SUPABASE_SERVICE_ROLE_KEY` doplňuje Supabase automaticky.

> Cena: starší návrh počítal s `pricing_config` = 490 Kč za studenta + 21 % DPH
> (funkce `calculate_order_amounts`). Současná funkce počítá 100 Kč za studenta bez DPH.
> Nastav `PRICE_PER_STUDENT_MINOR` podle skutečného ceníku a ověř, že frontend porovnává
> `total_minor` se stejnou částkou (starší `PaymentSubscriber.js` porovnává s částkou včetně DPH).

## Krok 3 – config.toml a nasazení funkcí

Do `supabase/config.toml` přidej obsah `supabase/config.toml.snippet`:

```toml
[functions.registration-order]
enabled = true
verify_jwt = false
entrypoint = "./functions/registration-order/index.ts"

[functions.stripe-webhook]
enabled = true
verify_jwt = false
entrypoint = "./functions/stripe-webhook/index.ts"
```

Nasazení:

```bash
supabase functions deploy registration-order --no-verify-jwt
supabase functions deploy stripe-webhook --no-verify-jwt
supabase functions list
```

## Krok 4 – Stripe Dashboard (checklist)

1. **Platební metody** (Settings → Payment methods), v testovacím režimu:
   - [ ] Cards – zapnuto
   - [ ] Apple Pay – zapnuto
   - [ ] Google Pay – zapnuto
   - [ ] PayPal – zapnuto, pokud ho chceš nabízet (ověř podporu měny CZK pro PayPal)
   - [ ] U každé metody ověř, že podporuje měnu **CZK**.
2. **Apple Pay doména** (nutné pro Express Checkout Element na webu):
   - [ ] Settings → Payment methods → Apple Pay → **Add new domain** → zadej doménu frontendu
     (např. `lms.tvoje-domena.cz`), stáhni ověřovací soubor a umísti ho na
     `https://<domena>/.well-known/apple-developer-merchantid-domain-association`.
   - Apple Pay / Google Pay se v prohlížeči zobrazí jen přes **HTTPS** a na podporovaném zařízení.
3. **Webhook**:
   - [ ] Developers → Webhooks → **Add endpoint**
   - [ ] URL: `https://ngkeopgrbyqpodzxlgkx.supabase.co/functions/v1/stripe-webhook`
   - [ ] Události: `payment_intent.succeeded`, `payment_intent.payment_failed`
   - [ ] Po vytvoření otevři endpoint → **Signing secret** → zkopíruj `whsec_...`
   - [ ] Ulož ho do Supabase:
     ```bash
     supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...
     ```
   - Pozor: pokud už máš starší endpoint na `payment-webhook`, rozhodni, který bude cílový,
     ať se platby nezpracovávají dvakrát různou logikou.

## Krok 5 – Testování

### registration-order přes curl

```bash
URL="https://ngkeopgrbyqpodzxlgkx.supabase.co/functions/v1/registration-order"

# 1) draft -> {"orderId":"..."}
curl -s -X POST "$URL" -H "Content-Type: application/json" \
  -d '{"action":"draft","values":{"email":"test@example.com"}}' -w "\nHTTP %{http_code}\n"

# 2) otp (doplň ORDER_ID z kroku 1) -> {"ok":true}
curl -s -X POST "$URL" -H "Content-Type: application/json" \
  -d '{"action":"otp","orderId":"ORDER_ID","code":"1234"}' -w "\nHTTP %{http_code}\n"

# 3) confirm, 2 studenti -> {"client_secret":"pi_..._secret_...","total_minor":20000}
curl -s -X POST "$URL" -H "Content-Type: application/json" \
  -d '{"action":"confirm","orderId":"ORDER_ID","students":[{"firstName":"Jan"},{"firstName":"Eva"}]}' -w "\nHTTP %{http_code}\n"

# 4) confirm znovu -> stejný client_secret (idempotence)
# 5) confirm se 3 studenty -> stejný client_secret, total_minor 30000
```

Preflight:

```bash
curl -i -X OPTIONS "$URL" -H "Origin: http://localhost:5173" -H "Access-Control-Request-Method: POST"
```

### Webhook přes Stripe CLI

```bash
stripe login
# lokální přeposílání (pro lokální supabase functions serve):
stripe listen --forward-to https://ngkeopgrbyqpodzxlgkx.supabase.co/functions/v1/stripe-webhook
# stripe listen vypíše whsec_... – pro lokální test ho nastav jako STRIPE_WEBHOOK_SECRET

stripe trigger payment_intent.succeeded
stripe trigger payment_intent.payment_failed
```

`stripe trigger` vytváří **vlastní** testovací PaymentIntent bez `metadata.orderId`, takže webhook
odpoví 200, ale žádnou objednávku nezmění (v logu bude „nenalezena objednávka“). Pro reálný test:
projdi draft → otp → confirm, pak ve Stripe (test mode) nebo přes Stripe.js zaplať PaymentIntent
testovací kartou `4242 4242 4242 4242` (úspěch) nebo `4000 0000 0000 0002` (zamítnutí).

Pak v SQL Editoru:

```sql
select id, status, total_minor, stripe_payment_intent_id, paid_at, updated_at
  from public.registration_orders order by created_at desc limit 5;
select * from public.stripe_webhook_events order by processed_at desc limit 10;
```

Ve Stripe Dashboardu → Webhooks → endpoint uvidíš historii doručení a návratové kódy.

## Krok 6 – Čtení logů Edge Functions

- **Studio:** Edge Functions → vyber funkci → záložka **Logs** (případně **Invocations**).
  Hledej řádky `DB chyba ...`, `Ověření podpisu webhooku selhalo`, `NESOULAD ČÁSTKY`.
- **CLI:**
  ```bash
  supabase functions logs registration-order   # u starších verzí CLI nemusí být k dispozici
  ```
  nebo v SQL Editoru / Logs Explorer dotaz nad `function_edge_logs`.
- Nová verze `registration-order` vrací text chyby DB přímo v JSON odpovědi, takže
  `curl ... -w` s tělem odpovědi často stačí.

## Co je potřeba dodělat ručně

- **Reálné OTP** (Twilio Verify / e-mail) – nyní placeholder.
- **Hook `onOrderPaid`** ve `stripe-webhook` – TODO pro založení studentů, tokeny, e-maily.
- CORS `Allow-Origin: *` – pro produkci zúžit na doménu frontendu.
- Endpointy jsou veřejné (bez JWT) – zvaž rate limiting / captcha proti zakládání draftů ve velkém.
