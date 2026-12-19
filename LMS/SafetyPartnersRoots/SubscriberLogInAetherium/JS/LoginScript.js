/**
 * Login UI – modal, tabs, accessibility
 * Auth logika je v Sanitize.js (module)
 */
(function () {
  const openLogIn = document.getElementById("openLogIn");
  const openSignup = document.getElementById("openSignUp");
  const modal = document.getElementById("loginModal");
  const closeModal = document.getElementById("closeModal");
  const backdrop = document.getElementById("modalBackdrop");
  const tabLogin = document.getElementById("tabLogin");
  const tabSignup = document.getElementById("tabSignup");
  const loginForm = document.getElementById("loginForm");
  const signUpForm = document.getElementById("signupForm");
  const modalTitle = document.getElementById("modalTitle");

  if (!modal || !openLogIn || !openSignup) {
    console.warn("[LoginScript] Chybí klíčové elementy modalu.");
    return;
  }

  function openModal(showSignup) {
    modal.hidden = false;
    modal.classList.add("is-open");
    document.body.style.overflow = "hidden";
    if (showSignup) {
      activateTab("signup");
    } else {
      activateTab("login");
    }
    const active = modal.querySelector(".login-form.active input");
    if (active) setTimeout(() => active.focus(), 50);
  }

  function closeModalFn() {
    modal.classList.remove("is-open");
    modal.hidden = true;
    document.body.style.overflow = "";
    clearMessage();
  }

  function activateTab(which) {
    const isLogin = which === "login";
    tabLogin.classList.toggle("active", isLogin);
    tabSignup.classList.toggle("active", !isLogin);
    tabLogin.setAttribute("aria-selected", String(isLogin));
    tabSignup.setAttribute("aria-selected", String(!isLogin));
    loginForm.classList.toggle("active", isLogin);
    signUpForm.classList.toggle("active", !isLogin);
    if (modalTitle) {
      modalTitle.textContent = isLogin ? "Přihlášení studenta" : "Registrace studenta";
    }
    clearMessage();
  }

  function clearMessage() {
    const msg = document.getElementById("formMessage");
    if (msg) {
      msg.hidden = true;
      msg.textContent = "";
      msg.className = "form-message";
    }
  }

  openLogIn.addEventListener("click", () => openModal(false));
  openSignup.addEventListener("click", () => openModal(true));
  closeModal.addEventListener("click", closeModalFn);
  if (backdrop) backdrop.addEventListener("click", closeModalFn);

  tabLogin.addEventListener("click", () => activateTab("login"));
  tabSignup.addEventListener("click", () => activateTab("signup"));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("is-open")) {
      closeModalFn();
    }
  });

  window.AetheriumLoginUI = {
    openModal,
    closeModal: closeModalFn,
    activateTab,
    clearMessage,
  };
})();
