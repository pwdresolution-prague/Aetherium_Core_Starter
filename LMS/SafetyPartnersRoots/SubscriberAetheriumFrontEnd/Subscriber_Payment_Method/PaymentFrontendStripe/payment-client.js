// payment-client.js
// =============================================================================
// Aetherium Core LMS – klient pro platební modál
// Stripe Express Checkout Element + Payment Element napojený na Edge funkci
// registration-order (draft -> otp -> confirm).
//
// Řeší hlavní problémy s mountováním Stripe Elements:
//   1. stripe.elements({ clientSecret, ... }) se vytváří JEN JEDNOU na daný
//      client_secret (žádné dvojité mountování ani probliknutí).
//   2. Express Checkout zůstává skrytý, dokud on('ready') nepotvrdí alespoň
//      jednu dostupnou rychlou metodu (Apple Pay / Google Pay / Link / PayPal).
//   3. Payment Element zůstává pod skeletonem až do on('ready'), pak plynule
//      naběhne bez poskočení výšky.
//   4. Čistý unmount/destroy při zavření modálu nebo změně počtu studentů.
//   5. Ochrana tlačítka proti dvojkliku během zpracování platby.
// =============================================================================

export const DEFAULT_FUNCTION_URL =
  "https://ngkeopgrbyqpodzxlgkx.supabase.co/functions/v1/registration-order";

/** Převede haléře (minor units) na čitelnou částku v Kč, např. 20000 -> "200 Kč". */
export function formatCzkFromMinor(minor) {
  const czk = Number(minor || 0) / 100;
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency",
    currency: "CZK",
    minimumFractionDigits: czk % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(czk);
}

/** Překlad nejčastějších chybových kódů Stripe do srozumitelné češtiny. */
function translateStripeError(error) {
  if (!error) return "Platbu se nepodařilo dokončit. Zkuste to prosím znovu.";
  const map = {
    card_declined: "Karta byla zamítnuta. Zkuste jinou kartu nebo platební metodu.",
    insufficient_funds: "Na kartě není dostatek prostředků.",
    expired_card: "Platnost karty vypršela.",
    incorrect_cvc: "Nesprávný bezpečnostní kód (CVC/CVV).",
    incorrect_number: "Neplatné číslo karty.",
    processing_error: "Došlo k chybě při zpracování platby. Zkuste to prosím za chvíli.",
    authentication_required: "Banka vyžaduje ověření platby (3D Secure).",
    incomplete_number: "Zadejte prosím celé číslo karty.",
    incomplete_cvc: "Zadejte prosím bezpečnostní kód karty.",
    incomplete_expiry: "Zadejte prosím platnost karty.",
  };
  return (
    map[error.decline_code] ||
    map[error.code] ||
    error.message ||
    "Platbu se nepodařilo dokončit."
  );
}

/**
 * Nízkoúrovňový API klient pro Supabase Edge funkci registration-order.
 * Kontrakt odpovídá backendu:
 *   draft   -> { orderId }
 *   otp     -> { ok: true }
 *   confirm -> { client_secret, total_minor }
 */
export function createRegistrationApi(functionUrl = DEFAULT_FUNCTION_URL) {
  async function post(action, payload) {
    let res;
    try {
      res = await fetch(functionUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
    } catch {
      throw new Error(
        "Nepodařilo se spojit se serverem plateb. Zkontrolujte připojení k internetu.",
      );
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Chyba serveru (HTTP ${res.status})`);
    }
    return data;
  }

  return {
    createDraft: (values) => post("draft", { values }),
    verifyOtp: (orderId, code) => post("otp", { orderId, code }),
    confirmOrder: (orderId, students) => post("confirm", { orderId, students }),
  };
}

/** Výchozí tmavý vzhled Stripe Elements sladěný s Aetherium Core LMS. */
const DEFAULT_APPEARANCE = {
  theme: "night",
  variables: {
    colorPrimary: "#38bdf8",
    colorBackground: "#172033",
    colorText: "#f8fafc",
    colorDanger: "#f87171",
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    borderRadius: "10px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": {
      border: "1px solid rgba(148, 163, 184, 0.25)",
      boxShadow: "none",
    },
    ".Input:focus": {
      border: "1px solid #38bdf8",
      boxShadow: "0 0 0 1px #38bdf8",
    },
  },
};

/**
 * Řídí celý platební modál a stavový automat:
 *   idle -> draft -> otp_verified -> confirming -> ready -> processing -> succeeded | failed
 */
export class AetheriumPaymentModal {
  constructor({
    modalSelector = "#aePaymentModal",
    stripePublishableKey,
    functionUrl = DEFAULT_FUNCTION_URL,
    returnUrl = window.location.origin + window.location.pathname,
    appearance = DEFAULT_APPEARANCE,
    onStateChange = null,
    onSuccess = null,
    onError = null,
  }) {
    if (!stripePublishableKey || !stripePublishableKey.startsWith("pk_")) {
      throw new Error("Chybí platný Stripe Publishable Key (pk_test_... nebo pk_live_...).");
    }
    if (typeof window.Stripe !== "function") {
      throw new Error('Stripe.js není načtený. Přidej <script src="https://js.stripe.com/v3/"></script>.');
    }

    this.stripePublishableKey = stripePublishableKey;
    this.stripe = window.Stripe(stripePublishableKey);
    this.api = createRegistrationApi(functionUrl);
    this.returnUrl = returnUrl;
    this.appearance = appearance;
    this.onStateChange = onStateChange;
    this.onSuccess = onSuccess;
    this.onError = onError;

    this.state = "idle";
    this.orderId = null;
    this.totalMinor = 0;
    this.studentCount = 0;

    // Reference na Stripe Elements (vytváří se vždy jen jednou na client_secret)
    this.currentClientSecret = null;
    this.elements = null;
    this.expressElement = null;
    this.paymentElement = null;
    this.isSubmitting = false;

    this.#bindDom(modalSelector);
  }

  #bindDom(selector) {
    const root = document.querySelector(selector);
    if (!root) throw new Error(`Platební modál '${selector}' nebyl v DOM nalezen.`);

    this.el = {
      root,
      summaryMeta: root.querySelector("#aeSummaryMeta"),
      summaryAmount: root.querySelector("#aeSummaryAmount"),
      errorBox: root.querySelector("#aePaymentError"),
      successBox: root.querySelector("#aePaymentSuccess"),
      successDetail: root.querySelector("#aePaymentSuccessDetail"),
      body: root.querySelector("#aePaymentBody"),
      expressSection: root.querySelector("#aeExpressSection"),
      expressMount: root.querySelector("#aeExpressCheckoutElement"),
      paymentStage: root.querySelector("#aePaymentStage"),
      paymentMount: root.querySelector("#aePaymentElement"),
      form: root.querySelector("#aePaymentForm"),
      submitBtn: root.querySelector("#aePaySubmitBtn"),
      submitLabel: root.querySelector("#aePaySubmitLabel"),
    };

    // Zavření kliknutím na křížek / backdrop
    this._onRootClick = (e) => {
      if (e.target.closest("[data-ae-close]") && !this.isSubmitting) {
        this.close();
      }
    };
    this.el.root.addEventListener("click", this._onRootClick);

    // Zavření klávesou Escape
    this._onKeyDown = (e) => {
      if (e.key === "Escape" && !this.el.root.hidden && !this.isSubmitting) {
        this.close();
      }
    };
    window.addEventListener("keydown", this._onKeyDown);

    // Odeslání formuláře Payment Elementu
    this._onFormSubmit = (e) => {
      e.preventDefault();
      this.confirmPayment();
    };
    this.el.form.addEventListener("submit", this._onFormSubmit);
  }

  #setState(next, detail = {}) {
    this.state = next;
    if (typeof this.onStateChange === "function") {
      this.onStateChange(next, detail);
    }
  }

  #showError(message) {
    this.el.errorBox.textContent = message;
    this.el.errorBox.hidden = false;
    if (typeof this.onError === "function") this.onError(message);
  }

  #clearError() {
    this.el.errorBox.hidden = true;
    this.el.errorBox.textContent = "";
  }

  #setSubmitBusy(busy, label) {
    this.isSubmitting = busy;
    this.el.submitBtn.dataset.busy = busy ? "true" : "false";
    this.el.submitBtn.disabled = busy || this.state !== "ready";
    if (label) this.el.submitLabel.textContent = label;
  }

  #openModalShell() {
    this.#clearError();
    this.el.successBox.hidden = true;
    this.el.body.hidden = false;
    this.el.root.hidden = false;
    document.body.style.overflow = "hidden";
  }

  /**
   * Kompletní tok od začátku (draft -> otp -> confirm -> otevření modálu).
   * Vhodné pro demo i pro stránku, která zakládá objednávku až při kliknutí na Zaplatit.
   */
  async startFullFlow({ values, otpCode, students }) {
    this.#openModalShell();
    this.el.paymentStage.dataset.loading = "true";
    this.el.submitBtn.disabled = true;
    this.el.submitLabel.textContent = "Zakládám objednávku…";

    try {
      this.#setState("draft");
      const { orderId } = await this.api.createDraft(values);
      this.orderId = orderId;

      this.el.submitLabel.textContent = "Ověřuji kód…";
      await this.api.verifyOtp(orderId, otpCode);
      this.#setState("otp_verified", { orderId });

      await this.openForVerifiedOrder({ orderId, students });
    } catch (err) {
      this.#setState("failed", { error: err });
      this.#showError(err.message || "Nepodařilo se připravit platbu.");
      this.el.paymentStage.dataset.loading = "false";
      this.el.submitLabel.textContent = "Zkuste to znovu";
    }
  }

  /**
   * Otevře platební modál pro objednávku, která už prošla draft + otp_verified
   * (např. z PaymentSubscriber.js pomocí getOrderId() a getImport().valid).
   */
  async openForVerifiedOrder({ orderId, students }) {
    if (!orderId) {
      throw new Error("Chybí orderId. Dokončete nejprve registraci a ověření OTP.");
    }
    if (!Array.isArray(students) || students.length === 0) {
      throw new Error("Seznam studentů je prázdný.");
    }

    this.#openModalShell();
    this.orderId = orderId;
    this.studentCount = students.length;
    this.el.summaryMeta.textContent = `${students.length} ${this.#pluralStudents(students.length)}`;

    try {
      this.#setState("confirming", { orderId, studentCount: students.length });
      this.el.submitBtn.disabled = true;
      this.el.submitLabel.textContent = "Připravuji platební bránu…";

      const { client_secret: clientSecret, total_minor: totalMinor } =
        await this.api.confirmOrder(orderId, students);

      if (!clientSecret) {
        throw new Error("Server nevrátil client_secret pro Stripe.");
      }

      const amountChanged = this.totalMinor !== totalMinor;
      this.totalMinor = totalMinor;
      this.el.summaryAmount.textContent = formatCzkFromMinor(totalMinor);

      // Pokud už máme namountované prvky pro stejný client_secret, nevytváříme je znovu!
      if (this.currentClientSecret === clientSecret && this.elements) {
        if (amountChanged && typeof this.elements.fetchUpdates === "function") {
          await this.elements.fetchUpdates();
        }
        this.el.paymentStage.dataset.loading = "false";
        this.#setState("ready", { orderId, totalMinor });
        this.#setSubmitBusy(false, `Zaplatit ${formatCzkFromMinor(totalMinor)}`);
        return;
      }

      // Nový client_secret -> čistě odmountujeme případné staré instance a mountneme jednou
      this.unmountElements();
      this.#mountElements(clientSecret, totalMinor);
    } catch (err) {
      this.#setState("failed", { error: err });
      this.#showError(err.message || "Nepodařilo se připravit platbu.");
      this.el.paymentStage.dataset.loading = "false";
      this.el.submitLabel.textContent = "Platbu nelze načíst";
    }
  }

  #mountElements(clientSecret, totalMinor) {
    this.currentClientSecret = clientSecret;
    this.el.paymentStage.dataset.loading = "true";
    this.el.expressSection.hidden = true;

    this.elements = this.stripe.elements({
      clientSecret,
      appearance: this.appearance,
      locale: "cs",
    });

    // 1) Express Checkout Element (Apple Pay / Google Pay / Link / PayPal)
    // Zobrazí se jen pokud Stripe nahlásí alespoň 1 dostupnou rychlou metodu -> nulový skok layoutu
    this.expressElement = this.elements.create("expressCheckout", {
      paymentMethods: {
        applePay: "auto",
        googlePay: "auto",
        link: "auto",
        paypal: "auto",
      },
      buttonHeight: 44,
    });

    this.expressElement.on("ready", ({ availablePaymentMethods }) => {
      const hasAny =
        availablePaymentMethods &&
        Object.values(availablePaymentMethods).some(Boolean);
      this.el.expressSection.hidden = !hasAny;
    });

    this.expressElement.on("confirm", () => {
      this.confirmPayment();
    });

    this.expressElement.mount(this.el.expressMount);

    // 2) Payment Element (karta + další metody v záložkách)
    // Zůstává pod skeletonem až do události 'ready', pak plynule naběhne
    this.paymentElement = this.elements.create("payment", {
      layout: {
        type: "tabs",
        defaultCollapsed: false,
      },
    });

    this.paymentElement.on("ready", () => {
      this.el.paymentStage.dataset.loading = "false";
      this.#setState("ready", { orderId: this.orderId, totalMinor });
      this.#setSubmitBusy(false, `Zaplatit ${formatCzkFromMinor(totalMinor)}`);
    });

    this.paymentElement.on("change", (ev) => {
      if (ev.complete) this.#clearError();
    });

    this.paymentElement.on("loaderror", (ev) => {
      this.el.paymentStage.dataset.loading = "false";
      this.#setState("failed", { error: ev.error });
      this.#showError(
        translateStripeError(ev.error) ||
          "Nepodařilo se načíst platební formulář Stripe.",
      );
    });

    this.paymentElement.mount(this.el.paymentMount);
  }

  /** Potvrdí platbu ze Stripe Elements (jak pro kartu, tak pro Express Checkout). */
  async confirmPayment() {
    if (!this.elements || this.isSubmitting || this.state !== "ready") return;

    this.#clearError();
    this.#setState("processing", { orderId: this.orderId });
    this.#setSubmitBusy(true, "Zpracovávám platbu…");

    try {
      const { error, paymentIntent } = await this.stripe.confirmPayment({
        elements: this.elements,
        confirmParams: {
          return_url: this.returnUrl,
        },
        redirect: "if_required",
      });

      if (error) {
        this.#setState("ready", { orderId: this.orderId });
        this.#setSubmitBusy(false, `Zaplatit ${formatCzkFromMinor(this.totalMinor)}`);
        this.#showError(translateStripeError(error));
        return;
      }

      if (paymentIntent && paymentIntent.status === "succeeded") {
        this.#handleSuccess(paymentIntent);
        return;
      }

      if (paymentIntent && paymentIntent.status === "processing") {
        this.#handleSuccess(
          paymentIntent,
          "Platba se zpracovává. Potvrzení pošleme e-mailem ihned po zaúčtování.",
        );
        return;
      }

      // Ostatní stavy (např. zrušené 3DS) – dovolíme uživateli zkusit znovu
      this.#setState("ready", { orderId: this.orderId });
      this.#setSubmitBusy(false, `Zaplatit ${formatCzkFromMinor(this.totalMinor)}`);
      this.#showError("Platba nebyla dokončena. Zkuste to prosím znovu.");
    } catch (err) {
      this.#setState("ready", { orderId: this.orderId });
      this.#setSubmitBusy(false, `Zaplatit ${formatCzkFromMinor(this.totalMinor)}`);
      this.#showError(err.message || "Neočekávaná chyba při potvrzování platby.");
    }
  }

  #handleSuccess(paymentIntent, customMessage) {
    this.isSubmitting = false;
    this.#setState("succeeded", { orderId: this.orderId, paymentIntent });
    this.el.body.hidden = true;
    this.el.successDetail.textContent =
      customMessage ||
      `Objednávka byla uhrazena (${formatCzkFromMinor(this.totalMinor)}). Další instrukce obdržíte e-mailem.`;
    this.el.successBox.hidden = false;

    if (typeof this.onSuccess === "function") {
      this.onSuccess({
        orderId: this.orderId,
        totalMinor: this.totalMinor,
        paymentIntent,
      });
    }
  }

  /** Bezpečně odmountuje Stripe elementy bez zanechání osiřelých iframe. */
  unmountElements() {
    try {
      this.expressElement?.unmount();
      this.expressElement?.destroy?.();
    } catch { /* ignore */ }
    try {
      this.paymentElement?.unmount();
      this.paymentElement?.destroy?.();
    } catch { /* ignore */ }

    this.expressElement = null;
    this.paymentElement = null;
    this.elements = null;
    this.currentClientSecret = null;
    this.el.expressSection.hidden = true;
  }

  /** Zavře modál a uklidí namountované Stripe Elements. */
  close() {
    this.el.root.hidden = true;
    document.body.style.overflow = "";
    this.unmountElements();
    if (this.state !== "succeeded") {
      this.#setState("idle");
    }
  }

  /** Úplné odstranění listenerů (pokud instanci zahazuješ). */
  destroy() {
    this.close();
    this.el.root.removeEventListener("click", this._onRootClick);
    window.removeEventListener("keydown", this._onKeyDown);
    this.el.form.removeEventListener("submit", this._onFormSubmit);
  }

  #pluralStudents(n) {
    if (n === 1) return "student";
    if (n >= 2 && n <= 4) return "studenti";
    return "studentů";
  }
}
