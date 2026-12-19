//LOGIKA: Express Checkout Element + payment Element ===================
//Officiální a legitimní cesta k aplikace platebních nástrojů s originálními brand značkami
//============================================================================================

const STRIPE_PUBLISHABLE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || 'pk_test_REPLACE_ME';

let stripe = null;
let elements = null;
let expressCheckoutElement = null;
let paymentElement = null;

const appearance = {
    theme: 'flat',
    variables: {
        colorPrimary: '#f75c1f',
        colorBackground: '#ffffff',
        colorText: '#001428',
        colorDanger: '#b00020',
        fontFamily: '"Lekton", "Courier New", monospace',
        borderRadius: '8px',
        spacingUnit: '4px',
    },
    rules: {
        '.Input': { border: '1px solid #003d80' },
        '.Input:focus': { borderColor: '#f75c1f', boxShadow: '0 0 0 1px #f75c1f' },
    },
};

async function loadStripe() {
    if (stripe) return stripe;
    if (!window.Stripe) {
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://js.stripe.com/v3/';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Nepodařilo se načíst Stripe.js'));
            document.head.appendChild(s);
        });
    }
    stripe = window.Stripe(STRIPE_PUBLISHABLE_KEY);
    return stripe;
}

/**
 * Mount Express Checkout + Payment Element
 * @param {string} clientSecret
 */
export async function mountExpressCheckout(clientSecret) {
    const stripeInstance = await loadStripe();

    elements = stripeInstance.elements({
        clientSecret,
        appearance,
    });

    // Express Checkout Element — oficiální tlačítka
    expressCheckoutElement = elements.create('expressCheckout', {
        buttonType: {
            applePay: 'buy',
            googlePay: 'buy',
            paypal: 'buynow',
        },
        layout: {
            maxColumns: 2,
            maxRows: 1,
            overflow: 'auto',
        },
    });

    const expressMount = document.getElementById('expressCheckoutElement');
    if (expressMount) {
        expressCheckoutElement.mount(expressMount);
    }

    // Payment Element (karta)
    paymentElement = elements.create('payment', {
        layout: 'tabs',
    });

    const paymentMount = document.getElementById('paymentElementId');
    if (paymentMount) {
        paymentMount.innerHTML = '';
        paymentElement.mount(paymentMount);
    }

    return { stripe: stripeInstance, elements };
}

export async function confirmPayment(returnUrl) {
    if (!stripe || !elements) throw new Error('Elements nejsou inicializované');
    const { error } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl || window.location.href },
    });
    if (error) throw error;
    return { ok: true };
}

export function unmountElements() {
    try { expressCheckoutElement?.unmount(); } catch {}
    try { paymentElement?.unmount(); } catch {}
    expressCheckoutElement = null;
    paymentElement = null;
    elements = null;
}

