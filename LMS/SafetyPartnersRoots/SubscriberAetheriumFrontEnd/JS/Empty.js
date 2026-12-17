export function safeSetText(element, value) {
  if (element) element.textContent = value ?? '';
}

export function safeSetHTML(element, value) {
  if (element) element.innerHTML = sanitizeHTML(value ?? '');
}
