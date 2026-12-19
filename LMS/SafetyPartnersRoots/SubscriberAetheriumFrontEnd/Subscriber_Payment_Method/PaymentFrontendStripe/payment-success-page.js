// payment-success-page.js – spouštěč samostatné stránky payment-success.html
import { launchPaymentSuccessSequence, pollOrderStatus, DEFAULT_LOGIN_URL } from './payment-success.js'
import { DEFAULT_FUNCTION_URL } from './payment-client.js'

const q = new URLSearchParams(location.search)
const orderId = q.get('order')
const preview = q.has('preview') || !orderId
const studentCount = Number(q.get('students')) || (preview ? 20 : null)
const env = import.meta.env ?? {}

window.__aeOverlay = launchPaymentSuccessSequence({
  orderId,
  studentCount,
  preview,
  autoRedirect: !preview,
  loginUrl: DEFAULT_LOGIN_URL, // TODO: přesná cesta k AetheriumLogIn (v payment-success.js)
  syncBackend: preview ? null : async ({ step }) => {
    await pollOrderStatus(orderId, {
      functionUrl: DEFAULT_FUNCTION_URL,
      anonKey: env.VITE_SUPABASE_ANON_KEY,
      onTick: () => step(0),
    })
    step(0); step(1); step(2)
    return { studentCount }
  },
})

// Jen pro ladění: ?freeze=4200 zmrazí CSS animace v daném čase (ms)
const freeze = Number(q.get('freeze'))
if (freeze) setTimeout(() => document.getAnimations().forEach((a) => a.pause()), freeze)
