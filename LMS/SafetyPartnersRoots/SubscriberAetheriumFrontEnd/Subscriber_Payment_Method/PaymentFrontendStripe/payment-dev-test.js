// payment-dev-test.js – VÝVOJOVÝ panel pro simulaci platby (jen localhost / 127.0.0.1 / ?test=1)
// Před produkcí smaž v payment-modal.html řádek:
//   <script type="module" src="./payment-dev-test.js"></script>
import { launchPaymentSuccessSequence } from './payment-success.js'

const isDev =
  ['localhost', '127.0.0.1'].includes(location.hostname) ||
  new URLSearchParams(location.search).has('test')

if (isDev) {
  const panel = document.createElement('div')
  panel.className = 'ae-devpanel'
  panel.innerHTML =
    '<span class="ae-devpanel__label">DEV · Testovací režim</span>' +
    '<button type="button" class="ae-devpanel__btn">🧪 Simulovat platbu (test)</button>' +
    '<span class="ae-devpanel__hint">Stripe test karta: 4242 4242 4242 4242</span>'
  document.body.appendChild(panel)

  panel.querySelector('button').addEventListener('click', () => {
    document.getElementById('aePaymentModal')?.setAttribute('hidden', '')
    panel.hidden = true
    launchPaymentSuccessSequence({
      orderId: 'test-' + Date.now(),
      studentCount: 20,
      preview: true,          // zobrazí „Přehrát animaci znovu“
      autoRedirect: false,    // v testu nepřesměrovává
      syncBackend: async ({ step }) => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms))
        await wait(800); step(0)
        await wait(900); step(1)
        await wait(800); step(2)
        return { studentCount: 20 }
      },
    })
  })
}
