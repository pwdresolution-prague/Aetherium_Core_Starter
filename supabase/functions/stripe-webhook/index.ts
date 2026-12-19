// supabase/functions/stripe-webhook/index.ts
// =============================================================================
// Edge Function: stripe-webhook
// Přijímá události ze Stripe a podle nich mění stav objednávky v tabulce
// registration_orders:
//   payment_intent.succeeded       -> 'paid'           (+ paid_at)
//   payment_intent.payment_failed  -> 'payment_failed'
//
// Stripe volá tuto funkci bez Supabase JWT, proto musí být nasazena
// s --no-verify-jwt. Pravost požadavku se ověřuje podpisem Stripe
// (hlavička "stripe-signature" + STRIPE_WEBHOOK_SECRET).
//
// Návratové kódy:
//   200 – zpracováno / ignorováno / duplicitní událost
//   400 – chybí nebo nesedí podpis
//   500 – chyba konfigurace nebo DB -> Stripe doručení zopakuje
// =============================================================================

import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

// Deno nemá Node.js crypto modul – pro ověření podpisu použijeme WebCrypto.
const cryptoProvider = Stripe.createSubtleCryptoProvider();

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const TABLE = "registration_orders";
const EVENTS_TABLE = "stripe_webhook_events";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OrderRow {
  id: string;
  status: string;
  total_minor: number | null;
  currency: string | null;
  stripe_payment_intent_id: string | null;
}

const ORDER_COLUMNS =
  "id, status, total_minor, currency, stripe_payment_intent_id";

function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// =============================================================================
// HOOK: logika po úspěšné platbě
// =============================================================================
// TODO: Sem doplnit navazující logiku po zaplacení, např.:
//   - založení studentů z registration_orders.students (tabulka students / auth),
//   - vystavení registračního tokenu (RPC fulfill_registration_order),
//   - odeslání potvrzovacího e-mailu / faktury.
// Funkce se volá pouze tehdy, když objednávka přešla do stavu 'paid'
// (nebo už 'paid' je a hook při předchozím pokusu selhal). Musí být
// IDEMPOTENTNÍ – Stripe může stejnou událost doručit vícekrát.
// Pokud hook vyhodí výjimku, webhook vrátí 500 a Stripe událost zopakuje.
async function onOrderPaid(orderId: string): Promise<void> {
  const { data: order, error } = await supabase
    .from(TABLE)
    .select("id, students, payload")
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    throw new Error(`Hook: nepodařilo se načíst objednávku ${orderId}: ${error.message}`);
  }

  const count = Array.isArray(order?.students) ? order!.students.length : 0;
  console.log(
    `[onOrderPaid] Objednávka ${orderId} zaplacena, studentů k založení: ${count}. (TODO: implementovat)`,
  );

  // TODO: implementace založení studentů apod.
}

// =============================================================================
// Vyhledání objednávky
// =============================================================================
async function findOrder(pi: Stripe.PaymentIntent): Promise<OrderRow | null> {
  // 1) Podle ID PaymentIntentu uloženého při confirm
  {
    const { data, error } = await supabase
      .from(TABLE)
      .select(ORDER_COLUMNS)
      .eq("stripe_payment_intent_id", pi.id)
      .maybeSingle();
    if (error) throw new Error(`DB chyba při hledání podle PI: ${error.message}`);
    if (data) return data as OrderRow;
  }

  // 2) Záložně podle metadata.orderId
  const orderId = pi.metadata?.orderId;
  if (orderId && UUID_RE.test(orderId)) {
    const { data, error } = await supabase
      .from(TABLE)
      .select(ORDER_COLUMNS)
      .eq("id", orderId)
      .maybeSingle();
    if (error) throw new Error(`DB chyba při hledání podle orderId: ${error.message}`);
    if (data) {
      const order = data as OrderRow;
      // Pokud má objednávka uložený jiný PI, jde o starší/osiřelý PaymentIntent.
      if (
        order.stripe_payment_intent_id &&
        order.stripe_payment_intent_id !== pi.id
      ) {
        console.warn(
          `PaymentIntent ${pi.id} nepatří k aktuální platbě objednávky ${order.id} (${order.stripe_payment_intent_id}) – ignoruji`,
        );
        return null;
      }
      return order;
    }
  }

  return null;
}

// =============================================================================
// Idempotence událostí
// =============================================================================
async function isEventProcessed(eventId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from(EVENTS_TABLE)
    .select("id")
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw new Error(`DB chyba při kontrole události: ${error.message}`);
  return !!data;
}

async function markEventProcessed(event: Stripe.Event): Promise<void> {
  const { error } = await supabase
    .from(EVENTS_TABLE)
    .upsert(
      { id: event.id, type: event.type, livemode: event.livemode },
      { onConflict: "id", ignoreDuplicates: true },
    );
  if (error) {
    // Nevadí pro správnost (změny stavu jsou idempotentní), jen zalogujeme.
    console.error(`Nepodařilo se zapsat zpracovanou událost ${event.id}:`, error);
  }
}

// =============================================================================
// Zpracování jednotlivých událostí
// =============================================================================
async function handleSucceeded(pi: Stripe.PaymentIntent): Promise<void> {
  const order = await findOrder(pi);
  if (!order) {
    console.warn(`payment_intent.succeeded: nenalezena objednávka pro ${pi.id}`);
    return;
  }

  if (order.status === "paid") {
    // Duplicitní doručení – stav už je správně, hook zopakujeme jen pro jistotu
    // (musí být idempotentní).
    console.log(`Objednávka ${order.id} už je paid`);
    await onOrderPaid(order.id);
    return;
  }

  // Kontrola částky a měny – ochrana proti nesouladu mezi Stripe a DB.
  if (
    order.total_minor !== null &&
    (pi.amount_received !== order.total_minor ||
      pi.currency?.toLowerCase() !== (order.currency ?? "czk").toLowerCase())
  ) {
    console.error("NESOULAD ČÁSTKY", {
      orderId: order.id,
      paymentIntent: pi.id,
      received: pi.amount_received,
      expected: order.total_minor,
      currency: pi.currency,
    });
    return; // stav neměníme, řeší se ručně
  }

  // Povolené výchozí stavy: payment_pending, a také payment_failed
  // (Stripe posílá payment_failed i po neúspěšném pokusu, po kterém může
  // uživatel stejný PaymentIntent zaplatit jinou kartou).
  const { data: updated, error } = await supabase
    .from(TABLE)
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      stripe_payment_intent_id: pi.id,
    })
    .eq("id", order.id)
    .in("status", ["payment_pending", "payment_failed"])
    .select("id");

  if (error) throw new Error(`DB chyba při nastavení paid: ${error.message}`);

  if (!updated || updated.length === 0) {
    // Souběžné doručení už stav změnilo, nebo je objednávka v neočekávaném stavu.
    const { data: cur } = await supabase
      .from(TABLE)
      .select("status")
      .eq("id", order.id)
      .maybeSingle();
    if (cur?.status === "paid") {
      await onOrderPaid(order.id);
      return;
    }
    console.warn(
      `Objednávka ${order.id} je ve stavu '${cur?.status}', nelze ji označit jako paid`,
    );
    return;
  }

  console.log(`Objednávka ${order.id} označena jako paid`);
  await onOrderPaid(order.id);
}

async function handleFailed(pi: Stripe.PaymentIntent): Promise<void> {
  const order = await findOrder(pi);
  if (!order) {
    console.warn(`payment_intent.payment_failed: nenalezena objednávka pro ${pi.id}`);
    return;
  }

  // Neúspěch nikdy nepřepíše zaplacenou objednávku; mění jen payment_pending.
  const { data: updated, error } = await supabase
    .from(TABLE)
    .update({ status: "payment_failed" })
    .eq("id", order.id)
    .eq("status", "payment_pending")
    .select("id");

  if (error) {
    throw new Error(`DB chyba při nastavení payment_failed: ${error.message}`);
  }

  const reason = pi.last_payment_error?.message ?? "neznámý důvod";
  if (updated && updated.length > 0) {
    console.log(`Objednávka ${order.id} označena jako payment_failed: ${reason}`);
  } else {
    console.log(
      `Objednávka ${order.id} (stav '${order.status}') – payment_failed ignorován: ${reason}`,
    );
  }
}

// =============================================================================
// Hlavní handler
// =============================================================================
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return text("Method not allowed", 405);
  }

  if (!STRIPE_WEBHOOK_SECRET || !STRIPE_SECRET_KEY) {
    console.error("Chybí STRIPE_WEBHOOK_SECRET nebo STRIPE_SECRET_KEY v Secrets");
    return text("Webhook není nakonfigurován", 500);
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return text("Chybí hlavička stripe-signature", 400);
  }

  // RAW tělo požadavku – jakákoliv úprava by rozbila ověření podpisu.
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      STRIPE_WEBHOOK_SECRET,
      undefined,
      cryptoProvider,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Ověření podpisu webhooku selhalo:", msg);
    return text(`Webhook Error: ${msg}`, 400);
  }

  try {
    if (await isEventProcessed(event.id)) {
      console.log(`Událost ${event.id} už byla zpracována – přeskakuji`);
      return text("duplicate");
    }

    switch (event.type) {
      case "payment_intent.succeeded":
        await handleSucceeded(event.data.object as Stripe.PaymentIntent);
        break;
      case "payment_intent.payment_failed":
        await handleFailed(event.data.object as Stripe.PaymentIntent);
        break;
      default:
        console.log(`Ignorovaná událost: ${event.type}`);
        return text("ignored");
    }

    await markEventProcessed(event);
    return text("ok");
  } catch (err) {
    console.error(`Chyba při zpracování události ${event.id} (${event.type}):`, err);
    // 5xx => Stripe doručení zopakuje později.
    return text("processing error", 500);
  }
});
