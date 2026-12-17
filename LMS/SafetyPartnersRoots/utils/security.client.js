import  DOMPurify  from 'dompurify'

export function sanitizeHTML(input){
    return DOMPurify.sanitize(input)
}

export function safeSetText(element, value){
    if (element) element.textContent = value ?? ''
}

export function safeSetHTML(element, value){
    if (element) element.innerHTML = sanitizeHTML(value ?? '')
}
