// supabase/functions/registration-order/index.ts
// =============================================================================
// Edge Function: registration-order
// Řídí registrační objednávku ve třech krocích (akcích):
//   draft   -> založí objednávku (status 'draft')            -> { orderId }
//   otp     -> ověří kód, status 'draft' -> 'otp_verified'   -> { ok: true }
//   confirm -> spočítá cenu, vytvoří Stripe PaymentIntent,
//              status 'otp_verified' -> 'payment_pending'   -> { client_secret, total_minor }
// Stav 'paid' nastavuje až webhook stripe-webhook po úspěšné platbě.
//
// Kontrakt s frontendem (orderId, ok, client_secret, total_minor) zůstává stejný
// jako v původní verzi. Chybové odpovědi mají tvar { error: "..." }.
// =============================================================================

import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

// CORS hlavičky – stejné jako v původní verzi (OPTIONS vrací 200).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// --- Konfigurace z proměnných prostředí (Secrets) ---------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";

// Cena za jednoho studenta v haléřích (minor units). Výchozí 100 Kč = 10000.
const DEFAULT_PRICE_PER_STUDENT_MINOR = 10000;
// Horní limit počtu studentů v jedné objednávce (ochrana proti nesmyslným částkám).
const MAX_STUDENTS = 1000;

const CURRENCY = "czk";
const TABLE = "registration_orders";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Service-role klient obchází RLS – proto smí běžet jen na serveru.
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

// --- Pomocné funkce ---------------------------------------------------------

/** Řádek objednávky, se kterým pracujeme (jen potřebné sloupce). */
interface OrderRow {
  id: string;
  status: string;
  payload: Record<string, unknown> | null;
  students: unknown;
  total_minor: number | null;
  stripe_payment_intent_id: string | null;
}

const ORDER_COLUMNS =
  "id, status, payload, students, total_minor, stripe_payment_intent_id";

/** Chyba s HTTP statusem – zachytí ji hlavní catch blok a vrátí JSON. */
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Přečte cenu za studenta z env; při neplatné hodnotě použije výchozí. */
function getPricePerStudentMinor(): number {
  const raw = Deno.env.get("PRICE_PER_STUDENT_MINOR");
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_PRICE_PER_STUDENT_MINOR;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    console.warn(
      `PRICE_PER_STUDENT_MINOR="${raw}" není kladné celé číslo, používám výchozí ${DEFAULT_PRICE_PER_STUDENT_MINOR}`,
    );
    return DEFAULT_PRICE_PER_STUDENT_MINOR;
  }
  return n;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function requireOrderId(v: unknown): string {
  if (typeof v !== "string" || !UUID_RE.test(v.trim())) {
    throw new HttpError(400, "Chybí nebo je neplatné orderId");
  }
  return v.trim().toLowerCase();
}

/** Najde e-mail v payloadu draftu (i vnořený, např. values.company.email). */
function findEmail(payload: unknown, depth = 0): string | undefined {
  if (!isPlainObject(payload) || depth > 3) return undefined;
  for (const key of ["email", "contactEmail", "contact_email"]) {
    const v = payload[key];
    if (typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) {
      return v.trim();
    }
  }
  for (const v of Object.values(payload)) {
    const found = findEmail(v, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Načte objednávku; 404 pokud neexistuje, 500 při chybě DB. */
async function loadOrder(orderId: string): Promise<OrderRow> {
  const { data, error } = await supabase
    .from(TABLE)
    .select(ORDER_COLUMNS)
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    console.error("DB chyba při načtení objednávky:", error);
    throw new HttpError(
      500,
      `Nepodařilo se načíst objednávku z databáze: ${error.message}`,
    );
  }
  if (!data) throw new HttpError(404, "Objednávka nenalezena");
  return data as OrderRow;
}

// =============================================================================
// Akce: draft
// =============================================================================
async function handleDraft(body: Record<string, unknown>): Promise<Response> {
  const { values } = body;
  if (values !== undefined && values !== null && !isPlainObject(values)) {
    throw new HttpError(400, "Pole 'values' musí být objekt s daty formuláře");
  }

  const { data, error } = await supabase
    .from(TABLE)
    .insert({ status: "draft", payload: values ?? {} })
    .select("id")
    .single();

  if (error) {
    console.error("DB chyba při zakládání draftu:", error);
    throw new HttpError(
      500,
      `Nepodařilo se založit objednávku: ${error.message}`,
    );
  }
  if (!data?.id) {
    throw new HttpError(500, "Databáze nevrátila ID nové objednávky");
  }

  return json({ orderId: data.id });
}

// =============================================================================
// Akce: otp
// =============================================================================
async function handleOtp(body: Record<string, unknown>): Promise<Response> {
  const orderId = requireOrderId(body.orderId);
  const code = body.code;

  // ---------------------------------------------------------------------------
  // TODO / PLACEHOLDER: ZÁSTUPNÉ OVĚŘENÍ OTP – NENÍ BEZPEČNÉ PRO PRODUKCI!
  // Přijme jakýkoliv kód o délce alespoň 4 znaků. Před spuštěním nahradit
  // reálným ověřením (např. Twilio Verify, nebo vlastní kód uložený jako hash
  // s expirací a limitem pokusů).
  // ---------------------------------------------------------------------------
  const isValid =
    (typeof code === "string" || typeof code === "number") &&
    String(code).trim().length >= 4;

  if (!isValid) {
    return json({ error: "Neplatný kód" }, 400);
  }

  const order = await loadOrder(orderId);

  // Idempotence: opakované ověření už ověřené objednávky je v pořádku.
  if (order.status === "otp_verified") {
    return json({ ok: true });
  }

  // OTP lze ověřit jen z draftu.
  if (order.status !== "draft") {
    throw new HttpError(
      409,
      `Objednávku ve stavu '${order.status}' nelze ověřit kódem`,
    );
  }

  // Podmínka .eq("status","draft") chrání proti souběžným požadavkům.
  const { data: updated, error } = await supabase
    .from(TABLE)
    .update({ status: "otp_verified" })
    .eq("id", orderId)
    .eq("status", "draft")
    .select("id");

  if (error) {
    console.error("DB chyba při ukládání otp_verified:", error);
    throw new HttpError(
      500,
      `Nepodařilo se uložit ověření kódu: ${error.message}`,
    );
  }
  if (!updated || updated.length === 0) {
    throw new HttpError(409, "Stav objednávky se mezitím změnil, zkuste to znovu");
  }

  return json({ ok: true });
}

// =============================================================================
// Akce: confirm
// =============================================================================
async function handleConfirm(body: Record<string, unknown>): Promise<Response> {
  // Bez Stripe klíče nemá smysl pokračovat – jasná chyba místo pádu Stripe SDK.
  if (!STRIPE_SECRET_KEY) {
    throw new HttpError(
      500,
      "Chybí STRIPE_SECRET_KEY v Secrets Edge Functions (supabase secrets set STRIPE_SECRET_KEY=sk_...)",
    );
  }

  const orderId = requireOrderId(body.orderId);
  const students = body.students;

  if (!Array.isArray(students) || students.length === 0) {
    throw new HttpError(400, "Chybí seznam studentů (students) nebo je prázdný");
  }
  if (students.length > MAX_STUDENTS) {
    throw new HttpError(400, `Příliš mnoho studentů (max. ${MAX_STUDENTS})`);
  }

  const studentCount = students.length;
  const pricePerStudentMinor = getPricePerStudentMinor();
  const totalMinor = studentCount * pricePerStudentMinor;

  if (!Number.isInteger(totalMinor) || totalMinor <= 0) {
    throw new HttpError(400, "Celková částka musí být větší než 0");
  }

  const order = await loadOrder(orderId);

  switch (order.status) {
    case "otp_verified":
      return await confirmNewPayment(order, students, studentCount, totalMinor);
    case "payment_pending":
    case "payment_failed":
      // Idempotentní opakování (např. uživatel obnovil stránku nebo zkusil
      // platbu znovu po neúspěchu) – vrátíme stejný client_secret.
      return await confirmExistingPayment(
        order,
        students,
        studentCount,
        totalMinor,
      );
    case "paid":
      throw new HttpError(409, "Objednávka je již zaplacená");
    case "canceled":
      throw new HttpError(409, "Objednávka je zrušená");
    case "draft":
      throw new HttpError(409, "Objednávka zatím není ověřena kódem (OTP)");
    default:
      throw new HttpError(
        409,
        `Objednávku ve stavu '${order.status}' nelze potvrdit`,
      );
  }
}

/** První potvrzení: vytvoří PaymentIntent a přepne otp_verified -> payment_pending. */
async function confirmNewPayment(
  order: OrderRow,
  students: unknown[],
  studentCount: number,
  totalMinor: number,
): Promise<Response> {
  const receiptEmail = findEmail(order.payload);

  const params: Stripe.PaymentIntentCreateParams = {
    amount: totalMinor,
    currency: CURRENCY,
    automatic_payment_methods: { enabled: true },
    metadata: {
      orderId: order.id,
      studentCount: String(studentCount),
    },
  };
  if (receiptEmail) params.receipt_email = receiptEmail;

  // Idempotency key: při opakovaném požadavku se stejnou částkou Stripe vrátí
  // tentýž PaymentIntent. Při jiné částce je klíč jiný, takže nevznikne konflikt.
  const paymentIntent = await stripe.paymentIntents.create(params, {
    idempotencyKey: `registration-order:${order.id}:confirm:${totalMinor}`,
  });

  const { data: updated, error } = await supabase
    .from(TABLE)
    .update({
      status: "payment_pending",
      students,
      total_minor: totalMinor,
      currency: CURRENCY,
      stripe_payment_intent_id: paymentIntent.id,
    })
    .eq("id", order.id)
    .eq("status", "otp_verified")
    .select("id");

  if (error) {
    console.error("DB chyba při ukládání payment_pending:", error);
    throw new HttpError(
      500,
      `Platba byla připravena ve Stripe, ale nepodařilo se uložit objednávku: ${error.message}`,
    );
  }

  if (!updated || updated.length === 0) {
    // Souběžný požadavek už objednávku posunul – načteme aktuální stav
    // a pokud už je payment_pending, vrátíme jeho client_secret.
    const fresh = await loadOrder(order.id);
    if (
      (fresh.status === "payment_pending" || fresh.status === "payment_failed") &&
      fresh.stripe_payment_intent_id
    ) {
      return await confirmExistingPayment(fresh, students, studentCount, totalMinor);
    }
    throw new HttpError(409, "Stav objednávky se mezitím změnil, zkuste to znovu");
  }

  return json({
    client_secret: paymentIntent.client_secret,
    total_minor: totalMinor,
  });
}

/** Opakované potvrzení: vrátí existující PaymentIntent, případně upraví částku. */
async function confirmExistingPayment(
  order: OrderRow,
  students: unknown[],
  studentCount: number,
  totalMinor: number,
): Promise<Response> {
  // Objednávka bez uloženého PI (např. předchozí pokus spadl) – vytvoříme nový.
  if (!order.stripe_payment_intent_id) {
    return await recreatePaymentIntent(order, students, studentCount, totalMinor);
  }

  const pi = await stripe.paymentIntents.retrieve(order.stripe_payment_intent_id);

  if (pi.status === "succeeded") {
    // Webhook ještě možná nestihl přepnout stav, ale platba už proběhla.
    throw new HttpError(409, "Objednávka je již zaplacená");
  }
  if (pi.status === "processing") {
    throw new HttpError(409, "Platba se právě zpracovává, vyčkejte prosím");
  }
  if (pi.status === "canceled") {
    return await recreatePaymentIntent(order, students, studentCount, totalMinor);
  }

  let clientSecret = pi.client_secret;
  const amountChanged = pi.amount !== totalMinor;

  if (amountChanged) {
    // Změnil se počet studentů -> upravíme částku existujícího PI
    // (client_secret zůstává stejný).
    const updatedPi = await stripe.paymentIntents.update(pi.id, {
      amount: totalMinor,
      metadata: {
        orderId: order.id,
        studentCount: String(studentCount),
      },
    });
    clientSecret = updatedPi.client_secret;
  }

  const { error } = await supabase
    .from(TABLE)
    .update({
      status: "payment_pending",
      students,
      total_minor: totalMinor,
      currency: CURRENCY,
    })
    .eq("id", order.id)
    .in("status", ["payment_pending", "payment_failed"]);

  if (error) {
    console.error("DB chyba při aktualizaci payment_pending:", error);
    throw new HttpError(
      500,
      `Nepodařilo se aktualizovat objednávku: ${error.message}`,
    );
  }

  return json({ client_secret: clientSecret, total_minor: totalMinor });
}

/** Vytvoří nový PaymentIntent pro objednávku, která už je payment_pending/payment_failed. */
async function recreatePaymentIntent(
  order: OrderRow,
  students: unknown[],
  studentCount: number,
  totalMinor: number,
): Promise<Response> {
  const receiptEmail = findEmail(order.payload);
  const params: Stripe.PaymentIntentCreateParams = {
    amount: totalMinor,
    currency: CURRENCY,
    automatic_payment_methods: { enabled: true },
    metadata: { orderId: order.id, studentCount: String(studentCount) },
  };
  if (receiptEmail) params.receipt_email = receiptEmail;

  const previous = order.stripe_payment_intent_id ?? "none";
  const paymentIntent = await stripe.paymentIntents.create(params, {
    idempotencyKey:
      `registration-order:${order.id}:recreate:${previous}:${totalMinor}`,
  });

  const { error } = await supabase
    .from(TABLE)
    .update({
      status: "payment_pending",
      students,
      total_minor: totalMinor,
      currency: CURRENCY,
      stripe_payment_intent_id: paymentIntent.id,
    })
    .eq("id", order.id)
    .in("status", ["payment_pending", "payment_failed"]);

  if (error) {
    console.error("DB chyba při ukládání nového PaymentIntentu:", error);
    throw new HttpError(
      500,
      `Nepodařilo se uložit objednávku: ${error.message}`,
    );
  }

  return json({
    client_secret: paymentIntent.client_secret,
    total_minor: totalMinor,
  });
}

// =============================================================================
// Hlavní handler
// =============================================================================
Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  // Kontrola základních secrets – jasná chyba v logu i v odpovědi.
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Chybí SUPABASE_URL nebo SUPABASE_SERVICE_ROLE_KEY");
    return json({ error: "Server není správně nakonfigurován (Supabase)" }, 500);
  }

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new HttpError(400, "Tělo požadavku není platný JSON");
    }
    if (!isPlainObject(body)) {
      throw new HttpError(400, "Tělo požadavku musí být JSON objekt");
    }

    switch (body.action) {
      case "draft":
        return await handleDraft(body);
      case "otp":
        return await handleOtp(body);
      case "confirm":
        return await handleConfirm(body);
      default:
        return json({ error: "Neznámá akce" }, 400);
    }
  } catch (err) {
    if (err instanceof HttpError) {
      return json({ error: err.message }, err.status);
    }
    console.error("Neočekávaná chyba v registration-order:", err);
    // Chyby Stripe mají čitelnou zprávu (např. neplatný klíč, částka mimo limit).
    const message = err instanceof Error ? err.message : "Interní chyba";
    return json({ error: message }, 500);
  }
});
