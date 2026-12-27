import { describe, expect, it } from 'vitest'
import {
  assessPayloadRisk,
  assessWithRedirects,
  HIGH_BAND_MIN,
  MAX_SCORE,
  MEDIUM_BAND_MIN,
  riskLevelFromScore,
  riskLevelLabel,
  SIGNAL_WEIGHTS,
  type RiskAssessment,
} from './riskSignals'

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

describe('SIGNAL_WEIGHTS', () => {
  it('names the point value for each scoring signal', () => {
    expect(SIGNAL_WEIGHTS['https-ok']).toBe(0)
    expect(SIGNAL_WEIGHTS['plain-text']).toBe(0)
    expect(SIGNAL_WEIGHTS['redirect-unresolved']).toBe(0)
    expect(SIGNAL_WEIGHTS['insecure-http']).toBe(20)
    expect(SIGNAL_WEIGHTS['odd-scheme']).toBe(20)
    expect(SIGNAL_WEIGHTS.shortener).toBe(20)
    expect(SIGNAL_WEIGHTS['odd-port']).toBe(20)
    expect(SIGNAL_WEIGHTS['redirect-cross-host']).toBe(20)
    expect(SIGNAL_WEIGHTS['dangerous-scheme']).toBe(45)
    expect(SIGNAL_WEIGHTS['ip-host']).toBe(45)
    expect(SIGNAL_WEIGHTS['at-sign']).toBe(45)
    expect(SIGNAL_WEIGHTS['suspicious-host']).toBe(45)
    expect(SIGNAL_WEIGHTS['redirect-https-downgrade']).toBe(45)
  })

  it('puts the named weight on the matching assessment signal', () => {
    const http = assessPayloadRisk('http://example.com/')
    const httpSignal = http.signals.find((s) => s.id === 'insecure-http')
    expect(httpSignal?.points).toBe(SIGNAL_WEIGHTS['insecure-http'])

    const js = assessPayloadRisk("javascript:alert('x')")
    const jsSignal = js.signals.find((s) => s.id === 'dangerous-scheme')
    expect(jsSignal?.points).toBe(SIGNAL_WEIGHTS['dangerous-scheme'])

    const https = assessPayloadRisk('https://example.com/qrguard-demo')
    const ok = https.signals.find((s) => s.id === 'https-ok')
    expect(ok?.points).toBe(SIGNAL_WEIGHTS['https-ok'])
  })

  it('reuses the same named weight on a final-URL signal', () => {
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

    const finalIp = result.signals.find((s) => s.id === 'final-ip-host')
    expect(finalIp?.points).toBe(SIGNAL_WEIGHTS['ip-host'])
  })
})

describe('score bands', () => {
  it('starts medium at 20 and high at 45', () => {
    expect(MEDIUM_BAND_MIN).toBe(20)
    expect(HIGH_BAND_MIN).toBe(45)
    expect(MAX_SCORE).toBe(100)
  })

  it('keeps 19 low and 20 medium', () => {
    expect(riskLevelFromScore(19)).toBe('low')
    expect(riskLevelFromScore(20)).toBe('medium')
  })

  it('keeps 44 medium and 45 high', () => {
    expect(riskLevelFromScore(44)).toBe('medium')
    expect(riskLevelFromScore(45)).toBe('high')
  })

  it('keeps a 0 score in the low band', () => {
    expect(riskLevelFromScore(0)).toBe('low')
    const result = assessPayloadRisk('https://example.com/qrguard-demo')
    expect(result.score).toBe(0)
    expect(result.level).toBe('low')
    expect(result.level).toBe(riskLevelFromScore(result.score))
  })
})

describe('rank from the total score', () => {
  it('keeps two medium warnings at medium', () => {
    const result = assessPayloadRisk('http://tinyurl.com/demo')

    expect(result.signals.some((s) => s.level === 'high')).toBe(false)
    expect(result.score).toBe(40)
    expect(result.level).toBe('medium')
    expect(result.level).toBe(riskLevelFromScore(result.score))
  })

  it('raises three medium warnings to high from the total', () => {
    const result = assessPayloadRisk('http://tinyurl.com:8443/demo')

    expect(result.signals.some((s) => s.level === 'high')).toBe(false)
    expect(result.score).toBe(60)
    expect(result.level).toBe('high')
    expect(result.level).toBe(riskLevelFromScore(result.score))
  })

  it('ranks one high warning from its 45-point score', () => {
    const result = assessPayloadRisk("javascript:alert('x')")

    expect(result.score).toBe(45)
    expect(result.level).toBe('high')
    expect(result.level).toBe(riskLevelFromScore(result.score))
  })
})

describe('reason totals', () => {
  it('adds the listed reason points up to the shown score', () => {
    const payloads = [
      'https://example.com/qrguard-demo',
      'http://example.com/',
      'mailto:demo@example.com',
      "javascript:alert('x')",
      'http://tinyurl.com/demo',
      'http://tinyurl.com:8443/demo',
      'QRGuard demo text payload',
    ]

    for (const payload of payloads) {
      const result = assessPayloadRisk(payload)
      expect(reasonPoints(result)).toBe(result.score)
      expect(result.maxScore).toBe(MAX_SCORE)
    }
  })

  it('adds redirect reason points up to the shown score', () => {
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

    expect(result.score).toBe(40)
    expect(reasonPoints(result)).toBe(result.score)
  })
})

describe('score cap', () => {
  it('clips later reasons so the total stays at 100', () => {
    const payload =
      'http://login-paypal.example:8443/' + 'a'.repeat(220) + '%20'.repeat(10)
    const result = assessPayloadRisk(payload)
    const rawTotal =
      SIGNAL_WEIGHTS['insecure-http'] +
      SIGNAL_WEIGHTS['suspicious-host'] +
      SIGNAL_WEIGHTS['odd-port'] +
      SIGNAL_WEIGHTS['long-payload'] +
      SIGNAL_WEIGHTS['heavy-encoding']

    expect(rawTotal).toBeGreaterThan(MAX_SCORE)
    expect(result.score).toBe(MAX_SCORE)
    expect(reasonPoints(result)).toBe(MAX_SCORE)

    const longPayload = result.signals.find((s) => s.id === 'long-payload')
    const encoding = result.signals.find((s) => s.id === 'heavy-encoding')
    expect(longPayload?.points).toBeLessThan(SIGNAL_WEIGHTS['long-payload'])
    expect(encoding?.points).toBe(0)

    const earlier = result.signals.filter(
      (s) => s.id !== 'long-payload' && s.id !== 'heavy-encoding',
    )
    for (const signal of earlier) {
      const key = signal.id
      expect(signal.points).toBe(SIGNAL_WEIGHTS[key])
    }
  })
})

function LEVEL_AT_LEAST_MEDIUM(level: 'low' | 'medium' | 'high'): boolean {
  return level === 'medium' || level === 'high'
}

function reasonPoints(result: RiskAssessment): number {
  return result.signals.reduce((sum, signal) => sum + signal.points, 0)
}
