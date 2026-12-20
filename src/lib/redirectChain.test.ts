import { describe, expect, it } from 'vitest'
import {
  followRedirectsWithFetch,
  httpUrlFromPayload,
  isRedirectStatus,
  resolveRedirectLocation,
} from './redirectChain'
import { isBlockedIp } from './privateAddress'

describe('httpUrlFromPayload', () => {
  it('accepts https URLs', () => {
    expect(httpUrlFromPayload('https://example.com/qrguard-demo')).toBe(
      'https://example.com/qrguard-demo',
    )
  })

  it('treats scheme-less hosts as https', () => {
    expect(httpUrlFromPayload('example.com/path')).toBe('https://example.com/path')
  })

  it('skips plain text and javascript payloads', () => {
    expect(httpUrlFromPayload('QRGuard demo text payload')).toBeNull()
    expect(httpUrlFromPayload("javascript:alert('x')")).toBeNull()
    expect(httpUrlFromPayload('mailto:demo@example.com')).toBeNull()
  })
})

describe('resolveRedirectLocation', () => {
  it('resolves a relative Location against the current URL', () => {
    expect(resolveRedirectLocation('https://example.com/a/b', '/next')).toBe(
      'https://example.com/next',
    )
  })

  it('keeps an absolute http(s) Location', () => {
    expect(
      resolveRedirectLocation('https://short.example/x', 'https://final.example/y'),
    ).toBe('https://final.example/y')
  })

  it('rejects javascript and data Locations', () => {
    expect(resolveRedirectLocation('https://example.com/', 'javascript:alert(1)')).toBeNull()
    expect(resolveRedirectLocation('https://example.com/', 'data:text/html,hi')).toBeNull()
  })

  it('rejects an empty Location', () => {
    expect(resolveRedirectLocation('https://example.com/', '   ')).toBeNull()
  })
})

describe('isRedirectStatus', () => {
  it('recognises common redirect codes', () => {
    expect(isRedirectStatus(301)).toBe(true)
    expect(isRedirectStatus(302)).toBe(true)
    expect(isRedirectStatus(307)).toBe(true)
    expect(isRedirectStatus(200)).toBe(false)
    expect(isRedirectStatus(404)).toBe(false)
  })
})

describe('followRedirectsWithFetch', () => {
  it('returns the final URL after a two-hop chain', async () => {
    const result = await followRedirectsWithFetch('https://start.example/go', async (url) => {
      if (url === 'https://start.example/go') {
        return { status: 302, location: 'https://mid.example/hop' }
      }
      if (url === 'https://mid.example/hop') {
        return { status: 302, location: '/done' }
      }
      return { status: 200, location: null }
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.finalUrl).toBe('https://mid.example/done')
      expect(result.hops).toHaveLength(3)
    }
  })

  it('fails closed when a hop returns an opaque status', async () => {
    const result = await followRedirectsWithFetch('https://example.com/', async () => ({
      status: 0,
      location: null,
    }))

    expect(result.status).toBe('blocked')
    if (result.status === 'blocked') {
      expect(result.message).toMatch(/cors|network/i)
    }
  })

  it('stops when Location is not http(s)', async () => {
    const result = await followRedirectsWithFetch('https://example.com/', async () => ({
      status: 302,
      location: 'javascript:alert(1)',
    }))

    expect(result.status).toBe('blocked')
    if (result.status === 'blocked') {
      expect(result.message).toMatch(/non-http/i)
    }
  })

  it('stops after the hop limit', async () => {
    const result = await followRedirectsWithFetch(
      'https://example.com/0',
      async (url) => {
        const n = Number(url.split('/').pop())
        return { status: 302, location: `https://example.com/${n + 1}` }
      },
      { maxHops: 2 },
    )

    expect(result.status).toBe('blocked')
    if (result.status === 'blocked') {
      expect(result.message).toMatch(/stopped after 2 redirects/i)
    }
  })

  it('fails closed on timeout', async () => {
    const result = await followRedirectsWithFetch(
      'https://example.com/',
      async (_url, signal) => {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 50)
          signal.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
          })
        })
        return { status: 200, location: null }
      },
      { timeoutMs: 10 },
    )

    expect(result.status).toBe('blocked')
    if (result.status === 'blocked') {
      expect(result.message).toMatch(/timed out/i)
    }
  })
})

describe('isBlockedIp', () => {
  it('blocks private and loopback addresses', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true)
    expect(isBlockedIp('10.0.0.8')).toBe(true)
    expect(isBlockedIp('192.168.1.9')).toBe(true)
    expect(isBlockedIp('172.16.4.1')).toBe(true)
    expect(isBlockedIp('169.254.1.1')).toBe(true)
    expect(isBlockedIp('::1')).toBe(true)
  })

  it('allows a public address', () => {
    expect(isBlockedIp('93.184.216.34')).toBe(false)
    expect(isBlockedIp('8.8.8.8')).toBe(false)
  })
})
