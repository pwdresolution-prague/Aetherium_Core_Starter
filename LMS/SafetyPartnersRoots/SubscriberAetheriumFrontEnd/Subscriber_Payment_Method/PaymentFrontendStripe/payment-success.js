// payment-success.js – Aetherium Core LMS: kinematická potvrzovací obrazovka po platbě.
// Vanilla ES modul. Použití:
//   import { launchPaymentSuccessSequence } from './payment-success.js'
//   launchPaymentSuccessSequence({ orderId, studentCount, loginUrl, syncBackend })

const MIN_CINEMATIC_MS = 6200
const STEP_START_MS = 3400
const AUTO_REDIRECT_MS = 5000

// TODO: uprav podle skutečné cesty ke složce AetheriumLogIn ve tvém projektu
export const DEFAULT_LOGIN_URL = '/SubscriberLogInAetherium/HTML/LoginIndex.html'

export const STEPS = [
  'Ověření platby přes Stripe',
  'Uložení objednávky a příprava načtení...',
  'Příprava přihlašovacího prostředí Aetherium core Basic',
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function czStudents(n) {
  if (n === 1) return '1 student'
  if (n >= 2 && n <= 4) return n + ' studenti'
  return n + ' studentů'
}

/**
 * Produkční hook: dotazuje stav objednávky, dokud webhook nenastaví 'paid'.
 * Doporučeno: přidat akci 'status' do Edge Function registration-order.
 */
export async function pollOrderStatus(orderId, {
  functionUrl,
  anonKey,
  intervalMs = 1200,
  timeoutMs = 30000,
  onTick,
} = {}) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(functionUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(anonKey ? { apikey: anonKey, Authorization: 'Bearer ' + anonKey } : {}),
        },
        body: JSON.stringify({ action: 'status', orderId }),
      })
      const data = await res.json().catch(() => ({}))
      onTick?.(data.status)
      if (data.status === 'paid' || data.status === 'token_issued') return data
      if (data.status === 'payment_failed' || data.status === 'canceled') {
        throw new Error('Platba nebyla dokončena (' + data.status + ').')
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Platba')) throw err
    }
    await sleep(intervalMs)
  }
  throw new Error('Potvrzení platby trvá déle než obvykle. Zkontrolujte prosím e-mail.')
}

/** Výchozí simulátor pro náhled. */
export async function simulateBackend({ step }) {
  await sleep(900); step(0)
  await sleep(1100); step(1)
  await sleep(800); step(2)
  return { ok: true }
}

class LightField {
  constructor(canvas, host) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.host = host
    this.mx = 0; this.my = 0; this.tx = 0; this.ty = 0; this.raf = 0
    this.resize = this.resize.bind(this); this.loop = this.loop.bind(this)
    this.onMove = (e) => {
      this.tx = (e.clientX / innerWidth - 0.5) * 2
      this.ty = (e.clientY / innerHeight - 0.5) * 2
    }
    this.resize()
    const count = Math.min(90, Math.round((innerWidth * innerHeight) / 16000))
    this.motes = Array.from({ length: count }, () => this.mote(true))
    addEventListener('resize', this.resize)
    addEventListener('pointermove', this.onMove)
    this.raf = requestAnimationFrame(this.loop)
  }
  mote(init) {
    return {
      x: Math.random() * this.w,
      y: init ? Math.random() * this.h : this.h + 10,
      r: Math.random() * 1.6 + 0.3,
      z: Math.random() * 0.8 + 0.2,
      vy: -(Math.random() * 0.25 + 0.06),
      vx: (Math.random() - 0.5) * 0.12,
      a: Math.random() * 0.6 + 0.2,
      p: Math.random() * Math.PI * 2,
      white: Math.random() < 0.35,
    }
  }
  resize() {
    const dpr = Math.min(2, devicePixelRatio || 1)
    this.w = innerWidth; this.h = innerHeight
    this.c.width = this.w * dpr; this.c.height = this.h * dpr
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  loop(t) {
    const { ctx } = this
    this.mx += (this.tx - this.mx) * 0.04; this.my += (this.ty - this.my) * 0.04
    this.host.style.setProperty('--as-px', (this.mx * 26).toFixed(2) + 'px')
    this.host.style.setProperty('--as-py', (this.my * 18).toFixed(2) + 'px')
    ctx.clearRect(0, 0, this.w, this.h)
    const gx = this.w / 2 + this.mx * 120, gy = this.h * 0.38 + this.my * 80
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(this.w, this.h) * 0.45)
    g.addColorStop(0, 'rgba(56,189,248,0.10)'); g.addColorStop(1, 'rgba(37,99,235,0)')
    ctx.fillStyle = g; ctx.fillRect(0, 0, this.w, this.h)
    for (const m of this.motes) {
      m.y += m.vy * m.z * 2; m.x += m.vx + Math.sin(t / 2400 + m.p) * 0.08
      if (m.y < -10) Object.assign(m, this.mote(false))
      const x = m.x + this.mx * 30 * m.z, y = m.y + this.my * 20 * m.z
      const tw = 0.6 + 0.4 * Math.sin(t / 900 + m.p)
      ctx.beginPath()
      ctx.fillStyle = m.white ? 'rgba(255,255,255,' + (m.a * tw) + ')' : 'rgba(125,211,252,' + (m.a * tw) + ')'
      ctx.shadowColor = 'rgba(56,189,248,0.8)'; ctx.shadowBlur = 6 * m.z
      ctx.arc(x, y, m.r * m.z + 0.2, 0, Math.PI * 2); ctx.fill()
    }
    ctx.shadowBlur = 0
    this.raf = requestAnimationFrame(this.loop)
  }
  destroy() {
    cancelAnimationFrame(this.raf)
    removeEventListener('resize', this.resize)
    removeEventListener('pointermove', this.onMove)
  }
}


const TEMPLATE_HTML = "  <canvas class=\"as-canvas\" aria-hidden=\"true\"></canvas>\n  <div class=\"as-grid\" aria-hidden=\"true\"></div>\n  <div class=\"as-bloom\" aria-hidden=\"true\"></div>\n  <main class=\"as-stage\">\n    <div class=\"as-emblem\" aria-hidden=\"true\">\n      <span class=\"as-ring\"></span><span class=\"as-ring as-ring--2\"></span>\n      <span class=\"as-emblem__glass\"></span>\n      <svg class=\"as-check\" viewBox=\"0 0 48 48\"><path d=\"M13 25 l7 7 l15 -16\"/></svg>\n    </div>\n    <h1 class=\"as-title\">Aetherium Core</h1>\n    <p class=\"as-subtitle\">E-learning Management System</p>\n    <div class=\"as-beam\" aria-hidden=\"true\"></div>\n    <p class=\"as-sign\">by <b>PWD-Resolution</b></p>\n    <section class=\"as-card\" aria-live=\"polite\">\n      <div class=\"as-card__head\"><span>Platba přijata</span><span data-as=\"count\">0 / 3</span></div>\n      <ol class=\"as-steps\">@@STEPS@@</ol>\n      <div class=\"as-ready\">\n        <h2 data-as=\"readyTitle\">Vše je připraveno.</h2>\n        <span class=\"as-pill\" data-as=\"pill\"></span>\n        <a class=\"as-cta\" data-as=\"cta\" href=\"#\">Pokračovat do Aetherium core login <span aria-hidden=\"true\">→</span></a>\n        <div class=\"as-redirect\" data-as=\"redirect\">\n          <span data-as=\"redirectLabel\">Přesměrování za 5 s</span>\n          <span class=\"as-redirect__bar\"><i data-as=\"redirectBar\"></i></span>\n          <button type=\"button\" class=\"as-ghost\" data-as=\"stay\">Zůstat zde</button>\n        </div>\n      </div>\n      <div class=\"as-progress\"><i data-as=\"progress\"></i></div>\n    </section>\n  </main>\n  @@REPLAY@@\n  <p class=\"as-sr\" role=\"status\">Platba přijata. Připravujeme váš účet.</p>"
const TEMPLATE = (o) => TEMPLATE_HTML
  .replace('@@STEPS@@', STEPS.map((s) => '<li class="as-step"><span class="as-step__icon"></span><span>' + s + '</span></li>').join(''))
  .replace('@@REPLAY@@', o.preview ? '<button type="button" class="as-ghost as-replay" data-as="replay">↻ Přehrát animaci znovu</button>' : '')


export class AetheriumSuccessOverlay {
  constructor({
    orderId = null,
    studentCount = null,
    loginUrl = DEFAULT_LOGIN_URL,
    syncBackend = null,
    preview = false,
    autoRedirect = true,
    mount = document.body,
    onReady = null,
    onReplay = null,
  } = {}) {
    Object.assign(this, { orderId, studentCount, loginUrl, syncBackend, preview, autoRedirect, mount, onReady, onReplay })
  }

  async play() {
    const root = document.createElement('div')
    root.className = 'as-overlay'
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-modal', 'true')
    root.setAttribute('aria-label', 'Platba přijata – Aetherium Core')
    root.innerHTML = TEMPLATE({ preview: this.preview })
    this.root = root
    this.mount.appendChild(root)
    this.$ = (k) => root.querySelector('[data-as="' + k + '"]')
    this.steps = [...root.querySelectorAll('.as-step')]
    requestAnimationFrame(() => root.classList.add('is-on'))
    if (!reducedMotion()) this.field = new LightField(root.querySelector('.as-canvas'), root)
    this.$('replay')?.addEventListener('click', () => this.replay())

    const fast = reducedMotion()
    const minTiming = sleep(fast ? 400 : MIN_CINEMATIC_MS)
    const stepGate = sleep(fast ? 0 : STEP_START_MS)
    let done = 0
    const queue = []
    const step = (i) => queue.push(i)
    stepGate.then(() => {
      this.#activate(0)
      const flush = () => {
        // max. jeden krok za 650 ms, aby byl postup čitelný i při rychlém backendu
        let advanced = false
        if (queue.length) {
          const i = queue.shift()
          if (i >= done) { this.#complete(i); done = i + 1; advanced = true }
        }
        if (done < 3) this.timer = setTimeout(flush, advanced && !fast ? 650 : 120)
      }
      flush()
    })

    let result = null, error = null
    const sync = this.syncBackend ?? (this.preview ? simulateBackend : null)
    try {
      result = sync ? await sync({ step, orderId: this.orderId }) : null
    } catch (err) { error = err }
    if (!error) { step(0); step(1); step(2) }
    await Promise.all([minTiming, stepGate])
    while (!error && done < 3) await sleep(100)
    clearTimeout(this.timer)
    if (error) return this.#fail(error)
    await sleep(fast ? 0 : 450)
    this.#ready(result)
    return result
  }

  #activate(i) {
    const el = this.steps[i]
    if (el && !el.classList.contains('is-done')) el.classList.add('is-active')
  }
  #complete(i) {
    const el = this.steps[i]; if (!el) return
    el.classList.remove('is-active'); el.classList.add('is-done')
    this.$('count').textContent = (i + 1) + ' / 3'
    this.$('progress').style.width = ((i + 1) / 3) * 100 + '%'
    this.#activate(i + 1)
  }
  #fail(err) {
    const active = this.steps.find((s) => !s.classList.contains('is-done'))
    active?.classList.remove('is-active'); active?.classList.add('is-error')
    this.$('count').textContent = 'Čeká na potvrzení'
    const p = document.createElement('p')
    p.style.cssText = 'margin:14px 0 0;font-size:.85rem;color:#cbd5e1'
    p.textContent = err?.message || 'Něco se nepovedlo. Platba je ale v pořádku – zkontrolujte e-mail.'
    this.root.querySelector('.as-card').appendChild(p)
  }
  #ready(result) {
    const card = this.root.querySelector('.as-card')
    const n = result?.studentCount ?? this.studentCount
    this.$('pill').textContent = (n ? czStudents(n) + ' · ' : '') + 'Zaplaceno'
    const cta = this.$('cta')
    cta.href = this.loginUrl
    card.classList.add('is-ready')
    requestAnimationFrame(() => cta.focus({ preventScroll: true }))
    this.onReady?.(result)
    if (!this.autoRedirect) { this.$('redirect').hidden = true; return }
    const bar = this.$('redirectBar'), label = this.$('redirectLabel')
    const t0 = performance.now()
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / AUTO_REDIRECT_MS)
      bar.style.width = k * 100 + '%'
      label.textContent = 'Přesměrování za ' + Math.ceil((1 - k) * AUTO_REDIRECT_MS / 1000) + ' s'
      if (k >= 1) return this.go()
      this.redirectRaf = requestAnimationFrame(tick)
    }
    this.redirectRaf = requestAnimationFrame(tick)
    this.$('stay').addEventListener('click', () => {
      cancelAnimationFrame(this.redirectRaf)
      label.textContent = 'Automatické přesměrování zrušeno'
      bar.parentElement.hidden = true
      this.$('stay').hidden = true
    })
  }
  go() {
    this.root.classList.add('is-leaving')
    setTimeout(() => location.assign(this.loginUrl), 650)
  }
  destroy() {
    cancelAnimationFrame(this.redirectRaf); clearTimeout(this.timer)
    this.field?.destroy(); this.root?.remove()
  }
  replay() {
    this.destroy()
    this.onReplay?.()
    const next = new AetheriumSuccessOverlay({
      orderId: this.orderId,
      studentCount: this.studentCount,
      loginUrl: this.loginUrl,
      syncBackend: this.syncBackend,
      preview: this.preview,
      autoRedirect: this.autoRedirect,
      mount: this.mount,
      onReady: this.onReady,
      onReplay: this.onReplay,
    })
    next.play()
  }
}

/** Zkratka: spustí sekvenci a vrátí instanci overlaye. */
export function launchPaymentSuccessSequence(options = {}) {
  const overlay = new AetheriumSuccessOverlay(options)
  overlay.play()
  return overlay
}
