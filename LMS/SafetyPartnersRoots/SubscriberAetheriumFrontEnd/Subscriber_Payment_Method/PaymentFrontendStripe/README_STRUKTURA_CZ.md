# PaymentFrontendStripe – mapa souborů

Pravidlo: HTML = jen struktura, CSS přes `<link>`, JS přes `<script src>`. Žádný inline kód.

| Soubor | Co dělá |
|---|---|
| `payment-modal.html` | Stránka s platebním modálem. Připojuje `payment-modal.css`, `payment-success.css`, Stripe.js, `paymentmodule.js` a (dev) `payment-dev-test.js`. |
| `payment-modal.css` | Vzhled modálu + pozadí (aurora, tečková struktura) + styl DEV panelu. |
| `paymentmodule.js` | Vstupní bod: načte objednávku ze `sessionStorage` (`aetherium.checkout`), otevře modál, po zaplacení spustí animaci. |
| `payment-client.js` | Třída `AetheriumPaymentModal` – volá Edge Function `registration-order` (draft → otp → confirm) a Stripe Elements. |
| `payment-return.js` | Návrat z PayPal / 3D Secure přesměrování (`handleStripeReturn`). |
| `payment-success.js` | Animovaná potvrzovací obrazovka (`launchPaymentSuccessSequence`). |
| `payment-success.css` | Vzhled potvrzovací obrazovky. |
| `payment-success.html` + `payment-success-page.js` | Samostatná stránka animace (`?preview=1` = náhled). |
| `payment-dev-test.js` | DEV panel „🧪 Simulovat platbu (test)“ – jen localhost / `?test=1`. |

## Tok po zaplacení
`paymentmodule.js` → `AetheriumPaymentModal({ onSuccess })` → zaplaceno → `celebrate()` → zavře modál → `launchPaymentSuccessSequence()` (z `payment-success.js`) → tlačítko / 5 s přesměrování na AetheriumLogIn.
U PayPal / 3DS: Stripe vrátí na `payment-modal.html?payment_intent_client_secret=…` → `handleStripeReturn` → při úspěchu stejné `celebrate()`.

## Reálný Stripe test
1. `.env`: `VITE_STRIPE_PUBLISHABLE_KEY=pk_test_…` (stejný sandbox jako `STRIPE_SECRET_KEY` v Supabase), `npm run dev`.
2. Projdi `PaymentIndex.html` → Zaplatit → karta `4242 4242 4242 4242`, libovolné budoucí datum, CVC `123`.
3. Po zaplacení naskočí animace.

## Simulace bez karty
Na localhostu je vlevo dole tlačítko **🧪 Simulovat platbu (test)**. Bez objednávky otevři `payment-modal.html?test=1` (stránka pak nepřesměruje zpět).

## Před produkcí
V `payment-modal.html` smaž řádek `<script type="module" src="./payment-dev-test.js"></script>` (a klidně i soubor).
Cestu k přihlášení uprav v `LOGIN_URL` (`paymentmodule.js`) a `DEFAULT_LOGIN_URL` (`payment-success.js`).
