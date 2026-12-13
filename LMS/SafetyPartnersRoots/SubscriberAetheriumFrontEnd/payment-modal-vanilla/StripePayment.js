// ============================================================
// StripePayment.js — Vanilla JS modal + method selection
// Přepsáno z Lovable PaymentModal.tsx
//
// Úkoly:
// 1) Otevřít / zavřít modal
// 2) Výběr metody (card / gpay / applepay / paypal)
// 3) Aktualizovat částku a tlačítko
// 4) Připravit mount point pro Stripe Elements
// 5) (TODO) reálné napojení na PaymentIntent + Appearance API
// ============================================================

const METHODS = {
    card:     { label: 'Karta',      hint: 'Visa, Mastercard — přes Stripe' },
    gpay:     { label: 'Google Pay', hint: 'Rychlá platba z Google účtu' },
    applepay: { label: 'Apple Pay',  hint: 'Safari / iPhone / Mac' },
    paypal:   { label: 'PayPal',     hint: 'Přihlášení do PayPal účtu' },
};

let currentMethod = 'card';
let currentOrder = null;
let isProcessing = false;

function $(sel, root = document) { return root.querySelector(sel); }
function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

function formatMoney(minor) {
    return new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK' }).format(minor / 100);
}

function openPaymentModal(order) {
    currentOrder = order;
    currentMethod = 'card';
    isProcessing = false;

    const modal = $('#paymentModal');
    if (!modal) return;

    $('#paymentModalAmount').textContent = `K úhradě ${formatMoney(order.total)}`;
    $('#modalPayButton').textContent = `Zaplatit ${formatMoney(order.total)} →`;
    $('#modalPayButton').disabled = false;

    // Reset states
    $('#paymentModalSuccess').hidden = true;
    $('#paymentModalBody').hidden = false;
    $('#paymentErrorId').textContent = '';
    $('#paymentStatusId').textContent = '';

    // Reset method selection
    $$('.PaymentMethod').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.method === 'card');
    });

    updatePlaceholder();

    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    // Focus close button for a11y
    setTimeout(() => $('.PaymentModalClose')?.focus(), 50);
}

function closePaymentModal() {
    const modal = $('#paymentModal');
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    isProcessing = false;
}

function updatePlaceholder() {
    const ph = $('#paymentElementPlaceholder');
    if (!ph) return;
    if (currentMethod === 'card') {
        ph.textContent = 'Zde se zobrazí Stripe Payment Element (karta).';
    } else {
        ph.textContent = `Po kliknutí se otevře okno ${METHODS[currentMethod].label}.`;
    }
}

function setProcessing(on) {
    isProcessing = on;
    const btn = $('#modalPayButton');
    if (btn) {
        btn.disabled = on;
        btn.textContent = on ? 'Zpracovávám…' : `Zaplatit ${formatMoney(currentOrder?.total ?? 0)} →`;
    }
}

function showSuccess() {
    $('#paymentModalBody').hidden = true;
    $('#paymentModalSuccess').hidden = false;
}

async function handlePay() {
    if (isProcessing || !currentOrder) return;

    setProcessing(true);
    $('#paymentErrorId').textContent = '';
    $('#paymentStatusId').textContent = 'Připravuji platbu…';

    try {
        // ============================================================
        // TODO: reálné napojení
        // 1. Zavolat registrationApi.confirmOrder(...) → získat client_secret
        // 2. Inicializovat Stripe + Elements s Appearance API
        // 3. Mountnout Payment Element / Express Checkout Element do #paymentElementId
        // 4. Zavolat stripe.confirmPayment() nebo confirmCardPayment()
        // ============================================================

        // Demo simulace (odstranit po napojení)
        await new Promise(r => setTimeout(r, 900));
        showSuccess();

        // Po úspěchu můžete přesměrovat nebo zavřít modal
        // setTimeout(closePaymentModal, 1800);

    } catch (err) {
        $('#paymentErrorId').textContent = err.message || 'Platba se nezdařila.';
        setProcessing(false);
    }
}

function bindModal() {
    const modal = $('#paymentModal');
    if (!modal) return;

    // Close
    modal.addEventListener('click', (e) => {
        if (e.target.closest('[data-close]')) closePaymentModal();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.hidden) closePaymentModal();
    });

    // Method selection
    $$('.PaymentMethod').forEach(btn => {
        btn.addEventListener('click', () => {
            currentMethod = btn.dataset.method;
            $$('.PaymentMethod').forEach(b => b.classList.toggle('is-active', b === btn));
            updatePlaceholder();
            // TODO: přepnout / znovu mountnout Stripe Element podle metody
        });
    });

    // Pay button
    $('#modalPayButton')?.addEventListener('click', handlePay);
}

// Expose for PaymentSubscriber.js
window.AetheriumPayment = {
    open: openPaymentModal,
    close: closePaymentModal,
};

// Auto-bind when DOM ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindModal);
} else {
    bindModal();
}
