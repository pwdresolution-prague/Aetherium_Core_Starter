// ============================================================
// ÚPRAVA do PaymentSubscriber.js
// Nahraďte funkci bindPayButton touto verzí
// ============================================================

function bindPayButton(order) {
    const btn = document.getElementById('payButtonId');
    if (!btn) return;

    btn.addEventListener('click', () => {
        // Místo redirectu otevřeme modal
        if (window.AetheriumPayment?.open) {
            window.AetheriumPayment.open(order);
        } else {
            console.error('AetheriumPayment není načteno');
        }
    });
}

// V init() nechte stávající volání bindPayButton(snap.order)
// a ujistěte se, že StripePayment.js je načten jako module po PaymentSubscriber.js
// (v PaymentIndex.html už je správné pořadí).
