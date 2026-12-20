import { describe, expect, it } from 'vitest'
import { assessPayloadRisk, assessWithRedirects, riskLevelLabel } from './riskSignals'

describe('assessPayloadRisk', () => {
  it('ranks a normal https URL as low risk', () => {
    const result = assessPayloadRisk('https://example.com/qrguard-demo')

    expect(result.level).toBe('low')
    expect(result.signals.some((s) => s.id === 'https-ok')).toBe(true)
    expect(result.reasons.length).toBeGreaterThan(0)
    expect(result.summary).toMatch(/no obvious risk|low risk/i)
  })

  it('flags insecure http as medium', () => {
    const result = assessPayloadRisk('http://example.com/page')

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
    expect(result.reasons.join(' ')).toMatch(/http/i)
  })

  it('flags known shorteners as medium', () => {
    const result = assessPayloadRisk('https://bit.ly/abc123')

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'shortener')).toBe(true)
    expect(result.reasons.join(' ')).toMatch(/shortener/i)
  })

  it('flags mailto as an odd scheme (medium)', () => {
    const result = assessPayloadRisk('mailto:demo@example.com')

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'odd-scheme')).toBe(true)
  })

  it('flags javascript: as high risk', () => {
    const result = assessPayloadRisk("javascript:alert('x')")

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'dangerous-scheme')).toBe(true)
    expect(result.summary).toMatch(/high risk/i)
  })

  it('flags data: URLs as high risk', () => {
    const result = assessPayloadRisk('data:text/html,hi')

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'dangerous-scheme')).toBe(true)
  })

  it('flags IP hosts as high risk', () => {
    const result = assessPayloadRisk('https://192.168.0.10/login')

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'ip-host')).toBe(true)
  })

  it('flags @ userinfo phishing pattern as high risk', () => {
    const result = assessPayloadRisk('https://paypal.com@evil.example/login')

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'at-sign')).toBe(true)
  })

  it('flags suspicious host keywords as high risk', () => {
    const result = assessPayloadRisk('https://secure-login-paypal.example/update')

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'suspicious-host')).toBe(true)
  })

  it('flags punycode hosts as high risk', () => {
    const result = assessPayloadRisk('https://xn--pple-43d.com/')

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'punycode')).toBe(true)
  })

  it('treats plain text as low risk', () => {
    const result = assessPayloadRisk('QRGuard demo text payload')

    expect(result.level).toBe('low')
    expect(result.signals.some((s) => s.id === 'plain-text')).toBe(true)
  })

  it('flags unparseable URL-like text as medium', () => {
    const result = assessPayloadRisk('https://exa mple.com/broken')

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'unparseable')).toBe(true)
  })

  it('stacks http + shortener and stays at least medium', () => {
    const result = assessPayloadRisk('http://tinyurl.com/demo')

    expect(LEVEL_AT_LEAST_MEDIUM(result.level)).toBe(true)
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
    expect(result.signals.some((s) => s.id === 'shortener')).toBe(true)
  })

  it('flags non-standard ports as medium', () => {
    const result = assessPayloadRisk('https://example.com:8443/app')

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'odd-port')).toBe(true)
  })

  it('does not flag the Vite localhost port as an odd port', () => {
    const result = assessPayloadRisk('http://localhost:5173/demo-redirect/start')

    expect(result.signals.some((s) => s.id === 'odd-port')).toBe(false)
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
  })
})

describe('assessWithRedirects', () => {
  it('adds a cross-host redirect signal', () => {
    const result = assessWithRedirects('https://short.example/go', {
      status: 'ok',
      startUrl: 'https://short.example/go',
      finalUrl: 'https://example.com/landed',
      via: 'browser',
      hops: [
        { url: 'https://short.example/go', status: 302, location: 'https://example.com/landed' },
        { url: 'https://example.com/landed', status: 200, location: null },
      ],
    })

    expect(result.signals.some((s) => s.id === 'redirect-cross-host')).toBe(true)
    expect(result.level).toBe('medium')
    expect(result.score).toBeGreaterThanOrEqual(20)
    expect(result.reasons.join(' ')).toMatch(/different host/i)
  })

  it('flags an https to http downgrade as high', () => {
    const result = assessWithRedirects('https://example.com/go', {
      status: 'ok',
      startUrl: 'https://example.com/go',
      finalUrl: 'http://example.com/plain',
      via: 'local-helper',
      hops: [
        { url: 'https://example.com/go', status: 302, location: 'http://example.com/plain' },
        { url: 'http://example.com/plain', status: 200, location: null },
      ],
    })

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'redirect-https-downgrade')).toBe(true)
  })

  it('flags a final http URL as medium when the start was already http', () => {
    const result = assessWithRedirects('http://example.com/start', {
      status: 'ok',
      startUrl: 'http://example.com/start',
      finalUrl: 'http://example.com/end',
      via: 'browser',
      hops: [
        { url: 'http://example.com/start', status: 302, location: 'http://example.com/end' },
        { url: 'http://example.com/end', status: 200, location: null },
      ],
    })

    expect(LEVEL_AT_LEAST_MEDIUM(result.level)).toBe(true)
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
    expect(result.signals.some((s) => s.id === 'redirect-insecure-final')).toBe(true)
  })

  it('does not repeat the http warning when there were no redirects', () => {
    const result = assessWithRedirects('http://example.com/', {
      status: 'ok',
      startUrl: 'http://example.com/',
      finalUrl: 'http://example.com/',
      via: 'local-helper',
      hops: [{ url: 'http://example.com/', status: 200, location: null }],
    })

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
    expect(result.signals.some((s) => s.id === 'redirect-insecure-final')).toBe(false)
  })

  it('keeps the local redirect demo at medium (http + host change)', () => {
    const result = assessWithRedirects('http://localhost:5173/demo-redirect/start', {
      status: 'ok',
      startUrl: 'http://localhost:5173/demo-redirect/start',
      finalUrl: 'https://example.com/qrguard-redirect-final',
      via: 'browser',
      hops: [
        {
          url: 'http://localhost:5173/demo-redirect/start',
          status: 302,
          location: 'http://localhost:5173/demo-redirect/hop',
        },
        {
          url: 'http://localhost:5173/demo-redirect/hop',
          status: 302,
          location: 'https://example.com/qrguard-redirect-final',
        },
        {
          url: 'https://example.com/qrguard-redirect-final',
          status: 404,
          location: null,
        },
      ],
    })

    expect(result.level).toBe('medium')
    expect(result.signals.some((s) => s.id === 'odd-port')).toBe(false)
    expect(result.signals.some((s) => s.id === 'insecure-http')).toBe(true)
    expect(result.signals.some((s) => s.id === 'redirect-cross-host')).toBe(true)
  })

  it('raises stacked medium signals to high', () => {
    const result = assessWithRedirects('http://bit.ly/demo', {
      status: 'ok',
      startUrl: 'http://bit.ly/demo',
      finalUrl: 'http://login-secure.example/phish',
      via: 'local-helper',
      hops: [
        { url: 'http://bit.ly/demo', status: 302, location: 'http://login-secure.example/phish' },
        { url: 'http://login-secure.example/phish', status: 200, location: null },
      ],
    })

    expect(result.level).toBe('high')
    expect(result.score).toBeGreaterThanOrEqual(45)
  })

  it('keeps the lexical rank when redirects cannot be followed', () => {
    const result = assessWithRedirects('https://example.com/qrguard-demo', {
      status: 'blocked',
      startUrl: 'https://example.com/qrguard-demo',
      hops: [],
      message: 'Could not follow redirects from this browser (blocked by CORS or a network error).',
    })

    expect(result.level).toBe('low')
    expect(result.signals.some((s) => s.id === 'redirect-unresolved')).toBe(true)
    expect(result.score).toBe(0)
  })

  it('re-scores a risky final URL even if the start looked ordinary', () => {
    const result = assessWithRedirects('https://safe.example/go', {
      status: 'ok',
      startUrl: 'https://safe.example/go',
      finalUrl: 'https://192.168.0.10/login',
      via: 'browser',
      hops: [
        { url: 'https://safe.example/go', status: 302, location: 'https://192.168.0.10/login' },
        { url: 'https://192.168.0.10/login', status: 200, location: null },
      ],
    })

    expect(result.level).toBe('high')
    expect(result.signals.some((s) => s.id === 'final-ip-host')).toBe(true)
  })
})

describe('riskLevelLabel', () => {
  it('returns human-readable labels', () => {
    expect(riskLevelLabel('low')).toBe('Low risk')
    expect(riskLevelLabel('medium')).toBe('Medium risk')
    expect(riskLevelLabel('high')).toBe('High risk')
  })
})

function LEVEL_AT_LEAST_MEDIUM(level: 'low' | 'medium' | 'high'): boolean {
  return level === 'medium' || level === 'high'
}
