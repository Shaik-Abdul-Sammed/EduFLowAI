/**
 * wakeUpHandler.js
 * Resilient fetch wrapper designed for free-tier server cold-starts (e.g. Render 15-min idle spin-down).
 * - Detects connection failures, timeouts, and 502/503/504 gateway states
 * - Displays a non-intrusive waking banner
 * - Retries after a 5 second grace period
 */

import { getFullApiUrl } from '../config/apiConfig'

let wakeUpBannerElement = null

export function showWakeUpBanner(message = 'Server is waking up... Please wait a moment.') {
  if (typeof document === 'undefined') return
  if (!wakeUpBannerElement) {
    wakeUpBannerElement = document.createElement('div')
    wakeUpBannerElement.id = 'eduflow-wake-up-banner'
    wakeUpBannerElement.style.cssText = `
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      background: linear-gradient(135deg, #1e293b, #0f172a);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
      padding: 12px 24px;
      border-radius: 9999px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
      z-index: 99999;
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 10px;
      backdrop-filter: blur(8px);
      transition: all 0.3s ease;
    `
    const spinner = document.createElement('span')
    spinner.style.cssText = `
      width: 14px;
      height: 14px;
      border: 2px solid #38bdf8;
      border-top-color: transparent;
      border-radius: 50%;
      display: inline-block;
      animation: spin 1s linear infinite;
    `
    wakeUpBannerElement.appendChild(spinner)
    const textNode = document.createElement('span')
    textNode.id = 'eduflow-wake-up-text'
    wakeUpBannerElement.appendChild(textNode)

    const styleTag = document.createElement('style')
    styleTag.textContent = '@keyframes spin { to { transform: rotate(360deg); } }'
    document.head.appendChild(styleTag)
    document.body.appendChild(wakeUpBannerElement)
  } else if (!document.body.contains(wakeUpBannerElement)) {
    document.body.appendChild(wakeUpBannerElement)
  }

  const textNode = document.getElementById('eduflow-wake-up-text')
  if (textNode) textNode.textContent = message
  wakeUpBannerElement.style.opacity = '1'
  wakeUpBannerElement.style.display = 'flex'
}

export function hideWakeUpBanner() {
  if (wakeUpBannerElement) {
    wakeUpBannerElement.style.opacity = '0'
    setTimeout(() => {
      if (wakeUpBannerElement) wakeUpBannerElement.style.display = 'none'
    }, 300)
  }
}

/**
 * Safely parse JSON from a fetch Response, falling back cleanly if empty or invalid HTML.
 * @param {Response} response
 * @param {*} [fallback={}]
 * @returns {Promise<*>}
 */
export async function safeJson(response, fallback = {}) {
  if (!response) return fallback
  try {
    if (typeof response.text === 'function') {
      const text = await response.text()
      if (typeof text === 'string' && text.trim()) {
        try {
          return JSON.parse(text)
        } catch (_err) {
          // ignore parsing error
        }
      }
    }
    if (typeof response.json === 'function') {
      try {
        return await response.json()
      } catch (_err) {
        // ignore json error
      }
    }
    return typeof response === 'object' && response !== null && !('ok' in response && 'status' in response) ? response : fallback
  } catch (_err) {
    if (typeof response?.json === 'function') {
      try {
        return await response.json()
      } catch (_e) {
        // ignore fallback error
      }
    }
    return fallback
  }
}

/**
 * Executes a fetch with automatic cold start detection and single 3s retry.
 * @param {string} url 
 * @param {RequestInit} [options] 
 * @returns {Promise<Response>}
 */
export async function wakeUpFetch(url, options = {}) {
  const mergedOptions = { ...options }
  let targetUrl = url
  if (typeof url === 'string' && !url.startsWith('http://') && !url.startsWith('https://')) {
    targetUrl = getFullApiUrl(url)
  }
  const urlStr = String(targetUrl || '').toLowerCase()
  const isAuthEndpoint = urlStr.includes('/auth/login') ||
    urlStr.includes('/auth/student-login') ||
    urlStr.includes('/auth/register') ||
    urlStr.includes('/auth/default-institution') ||
    urlStr.includes('/auth/emergency-seed') ||
    Boolean(options.skipAuth)

  if (isAuthEndpoint && mergedOptions.headers) {
    delete mergedOptions.headers.Authorization
    delete mergedOptions.headers.authorization
  } else if (!isAuthEndpoint && typeof localStorage !== 'undefined') {
    const token = localStorage.getItem('accessToken') || localStorage.getItem('token')
    if (token && !mergedOptions.headers?.Authorization && !mergedOptions.headers?.authorization) {
      mergedOptions.headers = {
        ...(mergedOptions.headers || {}),
        Authorization: `Bearer ${token}`
      }
    }
  }

  try {
    const res = await fetch(targetUrl, mergedOptions)
    // Never retry rate limits (429) — retrying worsens backoff windows and keeps banners stuck
    if (res.status === 429) {
      hideWakeUpBanner()
      return res
    }
    // Render returns 502/503/504 while warming up
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      showWakeUpBanner('Server is waking up... Please wait a moment.')
      await new Promise((resolve) => setTimeout(resolve, 2500))
      const retryRes = await fetch(targetUrl, mergedOptions)
      hideWakeUpBanner()
      return retryRes
    }
    hideWakeUpBanner()
    return res
  } catch (err) {
    if (err?.name === 'AbortError') {
      hideWakeUpBanner()
      throw err
    }
    // Network error or cold-start wake-up retry once
    showWakeUpBanner('Server is waking up... Please wait a moment.')
    await new Promise((resolve) => setTimeout(resolve, 2500))
    try {
      const retryRes = await fetch(targetUrl, mergedOptions)
      hideWakeUpBanner()
      return retryRes
    } catch (retryErr) {
      hideWakeUpBanner()
      throw retryErr
    }
  }
}

export default wakeUpFetch
