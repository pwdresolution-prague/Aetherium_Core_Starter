// paymentmodule.js – spouští platební modál a po zaplacení animovanou potvrzovací obrazovku
import { AetheriumPaymentModal } from './payment-client.js'
import { handleStripeReturn } from './payment-return.js'
import { launchPaymentSuccessSequence } from './payment-success.js'

const PK = (import.meta.env ?? {}).VITE_STRIPE_PUBLISHABLE_KEY
const CHECKOUT_KEY = 'aetherium.checkout'
// Edge Function: https://ngkeopgrbyqpodzxlgkx.supabase.co/functions/v1/registration-order
// (je nastavená jako DEFAULT_FUNCTION_URL v payment-client.js)
const LOGIN_URL = '/SubscriberLogInAetherium/HTML/LoginIndex.html' // TODO: přesná cesta k AetheriumLogIn

const banner = document.getElementById('aeReturnBanner')
const modalRoot = document.getElementById('aePaymentModal')
const show = (kind, msg) => {
  banner.hidden = false
  banner.className = `ae-banner ae-banner--${kind}`
  banner.textContent = msg
}

/** Zavře platební modál a spustí potvrzovací animaci. */
function celebrate({ orderId = null, studentCount = null } = {}) {
  sessionStorage.removeItem(CHECKOUT_KEY)
  if (modalRoot) modalRoot.hidden = true
  launchPaymentSuccessSequence({ orderId, studentCount, loginUrl: LOGIN_URL })
}

const params = new URLSearchParams(location.search)

if (params.has('payment_intent_client_secret')) {
  // Návrat z přesměrování (PayPal / 3D Secure)
  let saved = null
  try { saved = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) ?? 'null') } catch {}
  handleStripeReturn({
    stripePublishableKey: PK,
    onStatus: ({ kind, message }) => {
      if (kind === 'success') {
        celebrate({ orderId: saved?.orderId ?? null, studentCount: saved?.students?.length ?? null })
      } else {
        show(kind, message)
      }
    },
  })
} else {
  let data = null
  try { data = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) ?? 'null') } catch {}

  if (!data || !data.students?.length || Date.now() - data.t > 2 * 60 * 60 * 1000) {
    show('error', 'Chybí údaje objednávky. Přesměrovávám zpět…')
    // ?test=1 nechá stránku otevřenou (pro tlačítko simulace v payment-dev-test.js)
    if (!params.has('test')) setTimeout(() => location.replace('../PaymentIndex.html'), 1500)
  } else {
    try {
      const modal = new AetheriumPaymentModal({
        stripePublishableKey: PK,
        onSuccess: ({ orderId }) => celebrate({ orderId, studentCount: data.students.length }),
      })
      if (data.orderId) {
        await modal.openForVerifiedOrder({ orderId: data.orderId, students: data.students })
      } else {
        await modal.startFullFlow({ values: data.values, otpCode: '0000', students: data.students })
      }
    } catch (err) {
      show('error', err.message || 'Nepodařilo se otevřít platební okno.')
      console.error(err)
    }
  }
}
