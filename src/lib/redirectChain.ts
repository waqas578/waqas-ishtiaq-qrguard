export const MAX_REDIRECT_HOPS = 8
export const REDIRECT_TIMEOUT_MS = 4000
export const MAX_RESPONSE_BYTES = 32_768
export const PROXY_PATH = '/__qrguard/resolve'
export const DEMO_REDIRECT_PREFIX = '/demo-redirect/'

export type RedirectHop = {
  url: string
  status: number | null
  location: string | null
}

export type RedirectOk = {
  status: 'ok'
  startUrl: string
  hops: RedirectHop[]
  finalUrl: string
  via: 'browser' | 'local-helper'
}

export type RedirectBlocked = {
  status: 'blocked'
  startUrl: string
  hops: RedirectHop[]
  message: string
}

export type RedirectSkipped = {
  status: 'skipped'
  reason: string
}

export type RedirectCheck = RedirectOk | RedirectBlocked | RedirectSkipped

export type HopResponse = {
  status: number
  location: string | null
}

export type FetchHop = (url: string, signal: AbortSignal) => Promise<HopResponse>

export const CORS_OR_NETWORK_MESSAGE =
  'Could not follow redirects from this browser (blocked by CORS or a network error). The decoded URL is still shown and ranked from the text only. Nothing was opened.'

export function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

/**
 * Turn a decoded QR payload into an http(s) URL when possible.
 * Scheme-less hosts such as example.com are treated as https.
 */
export function httpUrlFromPayload(rawPayload: string): string | null {
  const payload = rawPayload.trim()
  if (!payload) return null

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(payload)
  const looksLikeHost =
    /^www\./i.test(payload) ||
    /^[a-z0-9.-]+\.[a-z]{2,}([/:?#]|$)/i.test(payload)

  if (!hasScheme && !looksLikeHost) return null

  try {
    const url = new URL(hasScheme ? payload : `https://${payload}`)
    const scheme = url.protocol.replace(/:$/, '').toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') return null
    if (!url.hostname) return null
    return url.href
  } catch {
    return null
  }
}

/** Resolve a Location header against the current URL. Rejects non-http(s) targets. */
export function resolveRedirectLocation(
  currentUrl: string,
  locationHeader: string,
): string | null {
  const trimmed = locationHeader.trim()
  if (!trimmed) return null

  try {
    const next = new URL(trimmed, currentUrl)
    const scheme = next.protocol.replace(/:$/, '').toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') return null
    return next.href
  } catch {
    return null
  }
}

export function hostnameOfUrl(urlString: string): string | null {
  try {
    return new URL(urlString).hostname.replace(/\.$/, '').toLowerCase()
  } catch {
    return null
  }
}

export function schemeOfUrl(urlString: string): string | null {
  try {
    return new URL(urlString).protocol.replace(/:$/, '').toLowerCase()
  } catch {
    return null
  }
}

function timeoutSignal(timeoutMs: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  }
}

/**
 * Walk a redirect chain with a caller-supplied hop fetcher.
 * Used by unit tests, the browser path, and the local Vite helper.
 */
export async function followRedirectsWithFetch(
  startUrl: string,
  fetchHop: FetchHop,
  options?: { maxHops?: number; timeoutMs?: number; via?: RedirectOk['via'] },
): Promise<RedirectOk | RedirectBlocked> {
  const maxHops = options?.maxHops ?? MAX_REDIRECT_HOPS
  const timeoutMs = options?.timeoutMs ?? REDIRECT_TIMEOUT_MS
  const via = options?.via ?? 'browser'
  const hops: RedirectHop[] = []
  const { signal, cancel } = timeoutSignal(timeoutMs)

  try {
    let current = startUrl

    for (let i = 0; i <= maxHops; i += 1) {
      if (signal.aborted) {
        return {
          status: 'blocked',
          startUrl,
          hops,
          message:
            'Redirect check timed out. The decoded URL is still shown; nothing was opened.',
        }
      }

      let response: HopResponse
      try {
        response = await fetchHop(current, signal)
      } catch {
        if (signal.aborted) {
          return {
            status: 'blocked',
            startUrl,
            hops,
            message:
              'Redirect check timed out. The decoded URL is still shown; nothing was opened.',
          }
        }
        return {
          status: 'blocked',
          startUrl,
          hops,
          message: CORS_OR_NETWORK_MESSAGE,
        }
      }

      if (response.status === 0) {
        hops.push({ url: current, status: 0, location: null })
        return {
          status: 'blocked',
          startUrl,
          hops,
          message: CORS_OR_NETWORK_MESSAGE,
        }
      }

      hops.push({
        url: current,
        status: response.status,
        location: response.location,
      })

      if (!isRedirectStatus(response.status)) {
        return {
          status: 'ok',
          startUrl,
          hops,
          finalUrl: current,
          via,
        }
      }

      if (!response.location) {
        return {
          status: 'blocked',
          startUrl,
          hops,
          message:
            'The server sent a redirect without a Location header. The decoded URL is still shown; nothing was opened.',
        }
      }

      const next = resolveRedirectLocation(current, response.location)
      if (!next) {
        return {
          status: 'blocked',
          startUrl,
          hops,
          message:
            'A redirect pointed at a non-http(s) address, so following stopped. Nothing was opened.',
        }
      }

      if (i === maxHops) {
        return {
          status: 'blocked',
          startUrl,
          hops,
          message: `Stopped after ${maxHops} redirects. The last URL reached is shown; nothing was opened.`,
        }
      }

      current = next
    }

    return {
      status: 'blocked',
      startUrl,
      hops,
      message: `Stopped after ${maxHops} redirects. Nothing was opened.`,
    }
  } finally {
    cancel()
  }
}
