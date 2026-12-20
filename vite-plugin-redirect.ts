import { lookup } from 'node:dns/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { isBlockedIp } from './src/lib/privateAddress.ts'
import {
  DEMO_REDIRECT_PREFIX,
  MAX_REDIRECT_HOPS,
  MAX_RESPONSE_BYTES,
  PROXY_PATH,
  REDIRECT_TIMEOUT_MS,
  followRedirectsWithFetch,
  httpUrlFromPayload,
  type HopResponse,
  type RedirectCheck,
} from './src/lib/redirectChain.ts'

export { isBlockedIp }

const LOCAL_DEMO_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(payload)
}

function requestHost(req: IncomingMessage): string {
  const host = req.headers.host ?? 'localhost'
  return host.split(':')[0]?.toLowerCase() ?? 'localhost'
}

function isLocalDemoUrl(url: URL, req: IncomingMessage): boolean {
  if (!url.pathname.startsWith(DEMO_REDIRECT_PREFIX)) return false
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!LOCAL_DEMO_HOSTS.has(host) && host !== requestHost(req)) return false
  return url.protocol === 'http:' || url.protocol === 'https:'
}

export async function assertSafeFetchTarget(
  rawUrl: string,
  req: IncomingMessage,
): Promise<URL> {
  const parsed = httpUrlFromPayload(rawUrl)
  if (!parsed) {
    throw new Error('Only http(s) URLs can be checked.')
  }

  const url = new URL(parsed)
  if (url.username || url.password) {
    throw new Error('URLs with embedded credentials are not fetched.')
  }

  if (isLocalDemoUrl(url, req)) {
    return url
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local or metadata hosts are not fetched by the helper.')
  }

  if (isBlockedIp(host)) {
    throw new Error('Private or loopback addresses are not fetched by the helper.')
  }

  try {
    const records = await lookup(host, { all: true })
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        throw new Error('That host resolves to a private address, so it was not fetched.')
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('private')) throw error
    throw new Error('Could not look up that host.')
  }

  return url
}

async function fetchHopLimited(
  url: string,
  signal: AbortSignal,
): Promise<HopResponse> {
  const headers = {
    Accept: '*/*',
    'User-Agent': 'QRGuard-local-demo',
  }

  let response = await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    credentials: 'omit',
    cache: 'no-store',
    signal,
    headers,
  })

  const headUnusable =
    response.status === 405 ||
    response.status === 501 ||
    (response.status >= 300 &&
      response.status < 400 &&
      !response.headers.get('Location'))

  if (headUnusable) {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal,
      headers,
    })
  }

  const location = response.headers.get('Location')

  if (response.body) {
    const reader = response.body.getReader()
    let received = 0
    try {
      while (received < MAX_RESPONSE_BYTES) {
        const { done, value } = await reader.read()
        if (done) break
        received += value?.byteLength ?? 0
      }
    } finally {
      try {
        await reader.cancel()
      } catch {
        // Body may already be closed.
      }
    }
  }

  return { status: response.status, location }
}

async function resolveForRequest(
  rawUrl: string,
  req: IncomingMessage,
): Promise<RedirectCheck> {
  const start = await assertSafeFetchTarget(rawUrl, req)

  return followRedirectsWithFetch(
    start.href,
    async (current, signal) => {
      await assertSafeFetchTarget(current, req)
      return fetchHopLimited(current, signal)
    },
    { maxHops: MAX_REDIRECT_HOPS, timeoutMs: REDIRECT_TIMEOUT_MS, via: 'local-helper' },
  )
}

function handleDemoRedirect(req: IncomingMessage, res: ServerResponse): boolean {
  const host = req.headers.host ?? 'localhost'
  const path = (req.url ?? '').split('?')[0] ?? ''

  if (path === '/demo-redirect/start') {
    res.statusCode = 302
    res.setHeader('Location', `http://${host}/demo-redirect/hop`)
    res.end('QRGuard demo redirect')
    return true
  }

  if (path === '/demo-redirect/hop') {
    res.statusCode = 302
    res.setHeader('Location', 'https://example.com/qrguard-redirect-final')
    res.end('QRGuard demo redirect')
    return true
  }

  return false
}

async function handleResolve(req: IncomingMessage, res: ServerResponse) {
  const requestUrl = new URL(req.url ?? '', 'http://localhost')
  const target = requestUrl.searchParams.get('url') ?? ''

  try {
    if (!target || target.length > 2048) {
      sendJson(res, 400, {
        status: 'blocked',
        startUrl: target,
        hops: [],
        message: 'Provide a single http(s) URL of reasonable length.',
      } satisfies RedirectCheck)
      return
    }

    const result = await resolveForRequest(target, req)
    sendJson(res, 200, result)
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'The local redirect helper could not check that URL.'
    sendJson(res, 200, {
      status: 'blocked',
      startUrl: target,
      hops: [],
      message: `${message} The decoded URL is still shown; nothing was opened.`,
    } satisfies RedirectCheck)
  }
}

function attach(middlewares: {
  use: (
    fn: (
      req: IncomingMessage,
      res: ServerResponse,
      next: () => void,
    ) => void,
  ) => void
}) {
  middlewares.use((req, res, next) => {
    if (handleDemoRedirect(req, res)) return

    const path = (req.url ?? '').split('?')[0] ?? ''
    if (path === PROXY_PATH && (req.method === 'GET' || req.method === 'HEAD')) {
      void handleResolve(req, res)
      return
    }

    next()
  })
}

/**
 * Local-only helper so npm run dev / preview can follow redirects that the
 * browser would block with CORS. Not included in the production static build.
 */
export function qrguardRedirectPlugin(): Plugin {
  return {
    name: 'qrguard-redirect',
    configureServer(server) {
      attach(server.middlewares)
    },
    configurePreviewServer(server) {
      attach(server.middlewares)
    },
  }
}
