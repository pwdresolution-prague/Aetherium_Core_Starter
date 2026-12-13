# Aetherium Core — Payment Modal (Vanilla přepis)

Kompletní přepis Lovable React modalu do HTML + CSS + Vanilla JS.

## Soubory

| Soubor | Účel |
|--------|------|
| `PaymentIndex.html` | Kompletní stránka s vloženým modalem |
| `PaymentModal.css` | Styly modalu, metod, success stavu |
| `StripePayment.js` | Logika otevření/zavření, výběr metody, stub pro Stripe |
| `PaymentSubscriber-patch.js` | Návod, jak upravit `bindPayButton` |

## Jak nasadit

1. Zkopírujte `PaymentIndex.html` do `Subscriber_Payment_Method/`.
2. Zkopírujte `PaymentModal.css` do stejné složky.
3. Zkopírujte `StripePayment.js` do stejné složky.
4. V `JS/PaymentSubscriber.js` nahraďte funkci `bindPayButton` verzí z `PaymentSubscriber-patch.js`.
5. Ujistěte se, že v HTML je odkaz na `PaymentModal.css` a `StripePayment.js` (už je).

## Co ještě zbývá (reálné Stripe)

V `StripePayment.js` je označený blok `TODO`. Po napojení na Edge funkci `registration-order`:

- Získat `client_secret` z `confirmOrder`.
- Inicializovat `Stripe` + `elements({ appearance, clientSecret })`.
- Mountnout `Payment Element` nebo `Express Checkout Element` do `#paymentElementId`.
- Na tlačítko zavolat `stripe.confirmPayment()`.

Appearance API barvy už máte připravené v předchozí konverzaci.

## Poznámky

- Modal se otevírá kliknutím na „Zaplatit“ v kalkulaci.
- Výběr metody je čistě vizuální (zatím).
- Success stav je demo (simulace 900 ms).
- ESC a klik na backdrop / křížek modal zavírá.
