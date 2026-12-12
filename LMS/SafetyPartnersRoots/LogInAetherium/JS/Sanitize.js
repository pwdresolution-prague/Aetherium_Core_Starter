/**
 * Auth + sanitizace pro Student Login / SignUp
 * Cesty relativní vůči LogInAetherium/JS/
 */
import { sanitizeHTML } from "../../utils/security.client.js";
import { supabase } from "./SupabaseConnectEnv.js";

const STUDENT_HOME = "../../SafetyPartnersFrontendStudent/Html/Index.html";

const phoneRegex = /^\+?(420|421)?\s?\d{3}\s?\d{3}\s?\d{3}$/;

function normalizePhone(rawPhone) {
  let phone = String(rawPhone || "")
    .replace(/\s/g, "")
    .replace(/-/g, "");
  if (phone.startsWith("+")) return phone;
  if (phone.startsWith("420") || phone.startsWith("421")) return "+" + phone;
  if (phone.length === 9) return "+420" + phone;
  return phone;
}

function showMessage(text, type = "error") {
  const el = document.getElementById("formMessage");
  if (!el) {
    console[type === "error" ? "error" : "log"](text);
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = "form-message is-" + type;
}

function setLoading(btn, loading) {
  if (!btn) return;
  btn.disabled = loading;
  if (loading) {
    btn.dataset.originalText = btn.textContent;
    btn.textContent = "Počkejte…";
  } else if (btn.dataset.originalText) {
    btn.textContent = btn.dataset.originalText;
  }
}

function mapAuthError(msg) {
  const m = (msg || "").toLowerCase();
  if (m.includes("invalid login") || m.includes("invalid credentials")) {
    return "Neplatný e-mail nebo heslo.";
  }
  if (m.includes("email not confirmed")) {
    return "E-mail ještě nebyl potvrzen. Zkontrolujte schránku.";
  }
  if (m.includes("already registered") || m.includes("user already")) {
    return "Tento e-mail je již registrován. Zkuste se přihlásit.";
  }
  if (m.includes("password")) {
    return "Heslo nesplňuje požadavky (min. 8 znaků).";
  }
  if (m.includes("rate") || m.includes("too many")) {
    return "Příliš mnoho pokusů. Zkuste to za chvíli.";
  }
  return msg || "Chyba autentizace.";
}

// ---------- LOGIN ----------
const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = document.getElementById("loginEmailInput")?.value.trim() || "";
    const password = document.getElementById("loginPasswordInput")?.value || "";
    const btn = document.getElementById("loginSubmitBtn");

    if (!email || !password) {
      showMessage("Vyplňte e-mail i heslo.", "error");
      return;
    }

    setLoading(btn, true);
    showMessage("Přihlašuji…", "info");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        console.error("Chyba přihlášení:", error.message);
        showMessage(mapAuthError(error.message), "error");
        return;
      }

      console.log("Login úspěšný", data?.user?.id);
      showMessage("Přihlášení úspěšné, přesměrovávám…", "success");
      window.location.href = STUDENT_HOME;
    } catch (err) {
      console.error(err);
      showMessage("Neočekávaná chyba při přihlášení.", "error");
    } finally {
      setLoading(btn, false);
    }
  });
}

// ---------- SIGNUP ----------
const signUpForm = document.getElementById("signupForm");
if (signUpForm) {
  signUpForm.addEventListener("submit", async (event) => {
    event.preventDefault()

    const rawName = document.getElementById("signupNameInput")?.value.trim() || "";
    const rawEmail = document.getElementById("signupEmailInput")?.value.trim() || "";
    const rawPhone = document.getElementById("signupPhoneInput")?.value.trim() || "";
    const token = document.getElementById("tokenInput")?.value.trim() || "";
    const password = document.getElementById("signupPasswordInput")?.value || "";
    const passwordAgain = document.getElementById("signupPasswordAgainInput")?.value || "";
    const btn = document.getElementById("signupSubmitBtn");

    if (!rawName) {
      showMessage("Zadejte jméno a příjmení.", "error");
      return;
    }
    if (!rawEmail) {
      showMessage("E-mail je povinný pro registraci.", "error");
      return;
    }
    if (password.length < 8) {
      showMessage("Heslo musí mít alespoň 8 znaků.", "error");
      return;
    }
    if (password !== passwordAgain) {
      showMessage("Hesla se neshodují.", "error");
      return;
    }

    const digits = rawPhone.replace(/\D/g, "");
    const compact = rawPhone.replace(/\s/g, "").replace(/-/g, "");
    if (!phoneRegex.test(compact) && digits.length < 9) {
      showMessage("Zadejte platné telefonní číslo (např. +420 123 456 789).", "error");
      return;
    }

    const phone = normalizePhone(rawPhone);
    const safeName = sanitizeHTML(rawName);
    const safeEmail = sanitizeHTML(rawEmail);
    const safeToken = token ? sanitizeHTML(token) : "";

    setLoading(btn, true);
    showMessage("Vytvářím účet…", "info");

    try {
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: safeEmail,
        password,
        options: {
          data: {
            full_name: safeName,
            phone,
            company_token: safeToken || null,
          },
        },
      });

      if (authError) {
        console.error("Chyba při registraci (Auth):", authError.message);
        showMessage(mapAuthError(authError.message), "error");
        return;
      }

      const userId = authData.user?.id;

      if (userId) {
        const profilePayload = {
          id: userId,
          name: safeName,
          email: safeEmail,
          phone,
          role: "Student",
        };
        if (safeToken) {
          profilePayload.company_token = safeToken;
        }

        const { error: profileError } = await supabase.from("profiles").insert([profilePayload]);

        if (profileError) {
          console.warn("Profil insert:", profileError.message);
          if (!/duplicate|unique|already/i.test(profileError.message)) {
            showMessage("Účet vytvořen, ale profil se neuložil: " + profileError.message, "error");
            return;
          }
        }

        showMessage("Registrace úspěšná, přesměrovávám…", "success");
        window.location.href = STUDENT_HOME;
      } else {
        showMessage(
          "Účet vytvořen. Pokud je zapnuté potvrzení e-mailu, zkontrolujte schránku.",
          "info"
        );
      }
    } catch (err) {
      console.error(err);
      showMessage("Neočekávaná chyba při registraci.", "error");
    } finally {
      setLoading(btn, false);
    }
  });
}
