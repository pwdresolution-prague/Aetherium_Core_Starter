// payment-return.js
// =============================================================================
// Zpracování návratu ze Stripe po přesměrování (PayPal, 3D Secure, bankovní
// přesměrování). Stripe přidá do URL parametry:
//   ?payment_intent=pi_...&payment_intent_client_secret=pi_..._secret_...&redirect_status=succeeded
//
// Tento modul ověří skutečný stav PaymentIntentu přes Stripe.js a vyčistí URL,
// aby opakované obnovení stránky (F5) nezobrazovalo starý banner znovu.
// =============================================================================

export async function handleStripeReturn({
  stripePublishableKey,
  onStatus,
  cleanUrl = true,
}) {
  const params = new URLSearchParams(window.location.search);
  const clientSecret = params.get("payment_intent_client_secret");
  if (!clientSecret) return null;

  if (typeof window.Stripe !== "function") {
    throw new Error('Stripe.js není načtený. Přidej <script src="https://js.stripe.com/v3/"></script>.');
  }

  const stripe = window.Stripe(stripePublishableKey);
  const { paymentIntent, error } = await stripe.retrievePaymentIntent(clientSecret);

  let result;
  if (error) {
    result = {
      status: "error",
      kind: "error",
      message: error.message || "Nepodařilo se ověřit výsledek platby.",
      paymentIntent: null,
    };
  } else {
    switch (paymentIntent.status) {
      case "succeeded":
        result = {
          status: "succeeded",
          kind: "success",
          message: "Platba proběhla úspěšně! Objednávku právě zpracováváme.",
          paymentIntent,
        };
        break;
      case "processing":
        result = {
          status: "processing",
          kind: "info",
          message: "Platba se zpracovává. Potvrzení ti pošleme e-mailem ihned po zaúčtování.",
          paymentIntent,
        };
        break;
      case "requires_payment_method":
        result = {
          status: "requires_payment_method",
          kind: "error",
          message: "Platba nebyla dokončena nebo byla zamítnuta. Zkus prosím jinou platební metodu.",
          paymentIntent,
        };
        break;
      default:
        result = {
          status: paymentIntent.status,
          kind: "info",
          message: `Stav platby: ${paymentIntent.status}`,
          paymentIntent,
        };
    }
  }

  // Vyčistíme citlivé parametry z adresního řádku (bez reloadu stránky)
  if (cleanUrl && window.history?.replaceState) {
    params.delete("payment_intent");
    params.delete("payment_intent_client_secret");
    params.delete("redirect_status");
    const qs = params.toString();
    const nextUrl = window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
    window.history.replaceState({}, document.title, nextUrl);
  }

  if (typeof onStatus === "function") onStatus(result);
  return result;
}
