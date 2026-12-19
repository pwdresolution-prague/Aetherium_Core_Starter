// ============================================================
// StripePayment.js — napojení modalu na Express Checkout
// ============================================================

import { registrationApi } from './JS/RegistrationApi.js';
import { mountExpressCheckout, confirmPayment, unmountElements } from './StripeAPI.js';
import { getImport, getOrderId } from '../JS/Shared/AetheriumClientStore.js';

let currentOrder = null;
let isProcessing = false;
let clientSecret = null;

function $(sel) { return document.querySelector(sel); }

function formatMoney(minor) {
    return new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK' }).format(minor / 100);
}

function openPaymentModal(order) {
    currentOrder = order;
    isProcessing = false;
    clientSecret = null;

    const modal = $('#paymentModal');
    if (!modal) return;

    $('#paymentModalAmount').textContent = `K úhradě ${formatMoney(order.total)}`;
    $('#modalPayButton').textContent = `Zaplatit ${formatMoney(order.total)} →`;
    $('#modalPayButton').disabled = false;

    $('#paymentModalSuccess').hidden = true;
    $('#paymentModalBody').hidden = false;
    $('#paymentErrorId').textContent = '';
    $('#paymentStatusId').textContent = '';

    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    preparePayment(order);
}

function closePaymentModal() {
    const modal = $('#paymentModal');
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    unmountElements();
}

async function preparePayment(order) {
    const statusEl = $('#paymentStatusId');
    const errorEl = $('#paymentErrorId');
    try {
        statusEl.textContent = 'Připravuji platební metody…';

        const students = getImport()?.valid ?? [];
        const res = await registrationApi.confirmOrder(getOrderId(), students);

        if (!res.client_secret) {
            throw new Error('Backend nevrátil client_secret. Uprav Edge funkci.');
        }
        clientSecret = res.client_secret;

        await mountExpressCheckout(clientSecret);
        statusEl.textContent = '';
    } catch (err) {
        errorEl.textContent = err.message || 'Nepodařilo se připravit platbu.';
        statusEl.textContent = '';
        console.error(err);
    }
}

async function handlePay() {
    if (isProcessing || !clientSecret) return;
    isProcessing = true;
    const btn = $('#modalPayButton');
    btn.disabled = true;
    btn.textContent = 'Zpracovávám…';

    try {
        await confirmPayment(window.location.origin + '/payment-return.html');
    } catch (err) {
        $('#paymentErrorId').textContent = err.message || 'Platba se nezdařila.';
        btn.disabled = false;
        btn.textContent = `Zaplatit ${formatMoney(currentOrder.total)} →`;
        isProcessing = false;
    }
}

//LOGIKA: Přepínání platební metody, mezi poskytovateli, platební brány tzn. Karta,Gpay,ApplePay,Paypal...

function bindPaymentMethods() {
    const buttons =  docuement.querrySelectorAll('.PaymentMethod')
    const expressMount = document.getElementById('.expressCheckoutElement')
    const paymentMount = document.getElementById('paymentElementId')
    const divider = document.querySelector('.PaymentDivider')

    if (!buttons.length) return

    function showForMethod(method) {
        //Výchozí pozice: vše schovat
        if (expressMount) expressMount.style.display = 'none'
        if (paymentMount) paymentMount.style.display = 'none'
        if (divider) divider.style.display = 'none'

        if (method === 'card') {
            //Zobrazena pouze karta
            if (paymentMount) paymentMount.style.display = 'block'
        } else {
            //GPay / AplePay / PayPal - Express Checkout
            if (expressMount) expressMount.style.display = 'block'
        }
    }

    buttons.forEach(btn => {
        btn.addEventListener('click', () => {
            buttons.forEach(b => b.classList.remove('is-active'))

            const method = btn.dataset.method //STATUS: card / apple / Google / Paypal
            showForMethod(method)

        })
    })

        //STATUS: Výchozí stav při otevření modalu (karta je active)
        showForMethod('card')

}



function bindModal() {
  const modal = $('#paymentModal');
  if (!modal) return;

  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closePaymentModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) closePaymentModal();
  });

  $('#modalPayButton')?.addEventListener('click', handlePay);

  // ← přidej tento řádek
  bindPaymentMethods();
}



window.AetheriumPayment = { open: openPaymentModal, close: closePaymentModal };

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindModal);
} else {
    bindModal();
}
