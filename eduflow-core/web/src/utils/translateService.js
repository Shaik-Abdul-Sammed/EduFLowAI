import { getFullApiUrl } from '../config/apiConfig'
import { safeJson } from './wakeUpHandler'

function sanitizeTranslatedHtml(rawHtml) {
  if (typeof DOMParser === 'undefined') {
    return String(rawHtml || '').replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
  }
  const doc = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html')
  doc.querySelectorAll('script, iframe, object, embed, link[rel="import"]').forEach((el) => el.remove())
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const val = attr.value.trim().toLowerCase()
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && val.startsWith('javascript:'))) {
        el.removeAttribute(attr.name)
      }
    }
  })
  return doc.body.innerHTML
}

// Simple DOM translation helper that posts element HTML to the backend
export async function translateElement(element, target = 'en') {
  if (!element) throw new Error('No DOM element provided')
  const html = element.innerHTML
  const resp = await fetch(getFullApiUrl('/v1/translate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ html, target })
  })
  if (!resp.ok) {
    const err = await safeJson(resp, null)
    throw new Error(err?.error || `Translate failed: ${resp.status}`)
  }
  const data = await safeJson(resp, {})
  if (data && data.html) {
    element.innerHTML = sanitizeTranslatedHtml(data.html)
    return data
  }
  return data
}

// Example usage:
// import { translateElement } from '../utils/translateService'
// translateElement(document.querySelector('#sidebar'), 'hi')
