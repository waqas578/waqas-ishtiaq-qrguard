import {
  CORS_OR_NETWORK_MESSAGE,
  PROXY_PATH,
  followRedirectsWithFetch,
  httpUrlFromPayload,
  type HopResponse,
  type RedirectCheck,
} from './redirectChain'

export {
  CORS_OR_NETWORK_MESSAGE,
  DEMO_REDIRECT_PREFIX,
  MAX_REDIRECT_HOPS,
  MAX_RESPONSE_BYTES,
  PROXY_PATH,
  REDIRECT_TIMEOUT_MS,
  followRedirectsWithFetch,
  hostnameOfUrl,
  httpUrlFromPayload,
  isRedirectStatus,
  resolveRedirectLocation,
  schemeOfUrl,
  type FetchHop,
  type HopResponse,
  type RedirectBlocked,
  type RedirectCheck,
  type RedirectHop,
  type RedirectOk,
  type RedirectSkipped,
} from './redirectChain'

async function readLocationFromBrowser(
  url: string,
  signal: AbortSignal,
): Promise<HopResponse> {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'manual',
    credentials: 'omit',
    cache: 'no-store',
    signal,
  })

  // Opaque redirects hide status and Location from JavaScript.
  if (response.type === 'opaqueredirect' || response.status === 0) {
    try {
      await response.body?.cancel()
    } catch {
      // Ignore body cancel errors on opaque responses.
    }
    return { status: 0, location: null }
  }

  const location = response.headers.get('Location')
  try {
    await response.body?.cancel()
  } catch {
    // Some browsers reject cancel after the headers are read.
  }

  return { status: response.status, location }
}

async function resolveViaLocalHelper(startUrl: string): Promise<RedirectCheck | null> {
  try {
    const endpoint = `${PROXY_PATH}?url=${encodeURIComponent(startUrl)}`
    const response = await fetch(endpoint, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    })

    if (response.status === 404) return null

    const data = (await response.json()) as RedirectCheck
    if (!data || typeof data !== 'object' || !('status' in data)) {
      return {
        status: 'blocked',
        startUrl,
        hops: [],
        message:
          'The local redirect helper returned an unexpected reply. The decoded URL is still shown; nothing was opened.',
      }
    }
    return data
  } catch {
    return null
  }
}

/**
 * Try to resolve the final http(s) URL for a decoded payload.
 * Never navigates the page. If the browser blocks the check, the local
 * Vite helper is tried; if that is missing, the result fails closed.
 */
export async function resolvePayloadRedirects(
  rawPayload: string,
): Promise<RedirectCheck> {
  const startUrl = httpUrlFromPayload(rawPayload)
  if (!startUrl) {
    return {
      status: 'skipped',
      reason: 'Redirect checks only run for http(s) destinations.',
    }
  }

  const browserResult = await followRedirectsWithFetch(
    startUrl,
    readLocationFromBrowser,
    { via: 'browser' },
  )

  if (browserResult.status === 'ok') {
    return browserResult
  }

  const helper = await resolveViaLocalHelper(startUrl)
  if (helper) return helper

  if (browserResult.hops.some((hop) => hop.status === 0)) {
    return {
      ...browserResult,
      message: CORS_OR_NETWORK_MESSAGE,
    }
  }

  return browserResult
}
