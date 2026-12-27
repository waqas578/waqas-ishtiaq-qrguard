import {
  hostnameOfUrl,
  schemeOfUrl,
  type RedirectCheck,
} from './redirectChain'

export type RiskLevel = 'low' | 'medium' | 'high'

export type RiskSignal = {
  id: string
  level: RiskLevel
  reason: string
  points: number
}

export type RiskAssessment = {
  level: RiskLevel
  score: number
  maxScore: number
  signals: RiskSignal[]
  reasons: string[]
  summary: string
}

/** Score is out of 100. Extra points above this are dropped from later reasons. */
export const MAX_SCORE = 100

/** Rank is taken from the total score, not from the worst single signal. */
export const MEDIUM_BAND_MIN = 20
export const HIGH_BAND_MIN = 45

/**
 * Named point values for each signal.
 * Medium warnings are 20 so one of them lands in the medium band.
 * High warnings are 45 so one of them lands in the high band.
 * Info notes add 0 so a normal https URL stays at 0 / low.
 */
export const SIGNAL_WEIGHTS: Record<string, number> = {
  empty: 20,
  'plain-text': 0,
  unparseable: 20,
  'dangerous-scheme': 45,
  'odd-scheme': 20,
  'insecure-http': 20,
  'unknown-scheme': 20,
  'at-sign': 45,
  'ip-host': 45,
  punycode: 45,
  shortener: 20,
  'many-subdomains': 20,
  'suspicious-host': 45,
  'odd-port': 20,
  'long-payload': 20,
  'heavy-encoding': 20,
  'https-ok': 0,
  'redirect-unresolved': 0,
  'redirect-skipped': 0,
  'redirect-cross-host': 20,
  'redirect-https-downgrade': 45,
  'redirect-insecure-final': 20,
  'redirect-many-hops': 20,
}

/** Common public URL shorteners — often hide the real destination. */
const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'bitly.com',
  't.co',
  'tinyurl.com',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'rebrand.ly',
  'cutt.ly',
  'shorturl.at',
  'rb.gy',
  'tiny.cc',
  'lnkd.in',
  's.id',
  'v.gd',
  'clck.ru',
])

/** Schemes that are unusual or unsafe for a “visit this site” QR. */
const ODD_SCHEMES = new Set([
  'javascript',
  'data',
  'vbscript',
  'file',
  'blob',
  'mailto',
  'tel',
  'sms',
  'ftp',
])

const DANGEROUS_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file', 'blob'])

const SUSPICIOUS_HOST_HINTS = [
  'login-',
  'secure-',
  'verify-',
  'account-',
  'update-',
  'confirm-',
  'free-',
  'prize',
  'wallet-',
  'paypal',
  'appleid',
  'microsoft-',
  'bank-',
]

const ZERO_POINT_IDS = new Set([
  'https-ok',
  'plain-text',
  'redirect-unresolved',
  'redirect-skipped',
])

function baseSignalId(id: string): string {
  return id.startsWith('final-') ? id.slice('final-'.length) : id
}

function pointsFor(id: string, level: RiskLevel): number {
  const key = baseSignalId(id)
  if (key in SIGNAL_WEIGHTS) return SIGNAL_WEIGHTS[key]
  if (ZERO_POINT_IDS.has(key)) return 0
  if (level === 'high') return HIGH_BAND_MIN
  if (level === 'medium') return MEDIUM_BAND_MIN
  return 0
}

function scoreOf(signals: RiskSignal[]): number {
  const total = signals.reduce((sum, signal) => sum + signal.points, 0)
  return Math.min(MAX_SCORE, total)
}

/** Map a total score onto low / medium / high. */
export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= HIGH_BAND_MIN) return 'high'
  if (score >= MEDIUM_BAND_MIN) return 'medium'
  return 'low'
}

/** Keep listed reason points adding up to the shown score. */
function capSignalPoints(signals: RiskSignal[]): RiskSignal[] {
  let remaining = MAX_SCORE
  return signals.map((signal) => {
    const points = Math.min(signal.points, remaining)
    remaining -= points
    return points === signal.points ? signal : { ...signal, points }
  })
}

function summaryFor(level: RiskLevel, signalCount: number): string {
  if (signalCount === 0) {
    return 'No obvious risk signals on this payload.'
  }
  switch (level) {
    case 'high':
      return 'High risk — treat this destination carefully and do not open it automatically.'
    case 'medium':
      return 'Medium risk — review the reasons below before deciding whether to visit.'
    default:
      return 'Low risk — a few mild signals only; still preview before you open anything.'
  }
}

function isLoopbackHost(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase()
  return value === 'localhost' || value === '127.0.0.1' || value === '::1'
}

function looksLikeIpv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false
    const n = Number(part)
    return n >= 0 && n <= 255
  })
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/\.$/, '').toLowerCase()
}

function isShortenerHost(host: string): boolean {
  if (SHORTENER_HOSTS.has(host)) return true
  for (const known of SHORTENER_HOSTS) {
    if (host.endsWith(`.${known}`)) return true
  }
  return false
}

function countDots(host: string): number {
  return host.split('.').filter(Boolean).length - 1
}

function pushSignal(
  signals: RiskSignal[],
  id: string,
  level: RiskLevel,
  reason: string,
) {
  if (signals.some((s) => s.id === id)) return
  signals.push({ id, level, reason, points: pointsFor(id, level) })
}

function finish(signals: RiskSignal[]): RiskAssessment {
  const capped = capSignalPoints(signals)
  const warningCount = capped.filter(
    (s) => !ZERO_POINT_IDS.has(baseSignalId(s.id)),
  ).length
  const score = scoreOf(capped)
  const level = riskLevelFromScore(score)
  return {
    level,
    score,
    maxScore: MAX_SCORE,
    signals: capped,
    reasons: capped.map((s) => s.reason),
    summary: summaryFor(level, warningCount),
  }
}

/**
 * Client-side heuristic risk ranking for a decoded QR payload.
 * Does not fetch the destination or call external reputation APIs.
 */
export function assessPayloadRisk(rawPayload: string): RiskAssessment {
  const payload = rawPayload.trim()
  const signals: RiskSignal[] = []

  if (!payload) {
    pushSignal(signals, 'empty', 'medium', 'Decoded payload is empty.')
    return finish(signals)
  }

  // Plain text (no scheme and no URL-like shape)
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(payload)
  const looksLikeUrl =
    hasScheme ||
    /^www\./i.test(payload) ||
    /^[a-z0-9.-]+\.[a-z]{2,}([/:?#]|$)/i.test(payload)

  if (!looksLikeUrl) {
    pushSignal(
      signals,
      'plain-text',
      'low',
      'Payload is plain text, not a website URL.',
    )
    return finish(signals)
  }

  let url: URL
  try {
    // Allow scheme-less hosts like example.com or www.example.com
    const candidate = hasScheme ? payload : `https://${payload}`
    url = new URL(candidate)
  } catch {
    pushSignal(
      signals,
      'unparseable',
      'medium',
      'Payload looks URL-like but could not be parsed cleanly.',
    )
    return finish(signals)
  }

  const scheme = url.protocol.replace(/:$/, '').toLowerCase()
  const host = hostnameOf(url)

  if (DANGEROUS_SCHEMES.has(scheme)) {
    pushSignal(
      signals,
      'dangerous-scheme',
      'high',
      `Uses a dangerous scheme (${scheme}:) that can run code or access local files.`,
    )
  } else if (ODD_SCHEMES.has(scheme)) {
    pushSignal(
      signals,
      'odd-scheme',
      'medium',
      `Uses an unusual scheme for a web visit (${scheme}:).`,
    )
  } else if (scheme === 'http') {
    pushSignal(
      signals,
      'insecure-http',
      'medium',
      'Uses http (not https), so traffic is not encrypted.',
    )
  } else if (scheme !== 'https') {
    pushSignal(
      signals,
      'unknown-scheme',
      'medium',
      `Uses an uncommon scheme (${scheme}:).`,
    )
  }

  // Credential phishing pattern: userinfo before host (https://user@host)
  if (
    (url.username || url.password) &&
    scheme !== 'mailto' &&
    scheme !== 'tel' &&
    scheme !== 'sms'
  ) {
    pushSignal(
      signals,
      'at-sign',
      'high',
      'Contains an @ before the host — often used to disguise the real destination.',
    )
  }

  if (host) {
    if (looksLikeIpv4(host) || host.startsWith('[') || host.includes(':')) {
      pushSignal(
        signals,
        'ip-host',
        'high',
        'Points at a raw IP address instead of a normal domain name.',
      )
    }

    if (host.includes('xn--')) {
      pushSignal(
        signals,
        'punycode',
        'high',
        'Host uses punycode (xn--…), which can hide lookalike characters.',
      )
    }

    if (isShortenerHost(host)) {
      pushSignal(
        signals,
        'shortener',
        'medium',
        `Host looks like a known URL shortener (${host}), which hides the final site.`,
      )
    }

    if (countDots(host) >= 3) {
      pushSignal(
        signals,
        'many-subdomains',
        'medium',
        'Host has many subdomains, which can look more trustworthy than it is.',
      )
    }

    const hostLower = host.toLowerCase()
    for (const hint of SUSPICIOUS_HOST_HINTS) {
      if (hostLower.includes(hint)) {
        pushSignal(
          signals,
          'suspicious-host',
          'high',
          'Host name includes words often used in phishing pages (e.g. login, verify, paypal).',
        )
        break
      }
    }
  }

  // Local Vite demo URLs use ports such as 5173; do not treat those as odd.
  if (
    url.port &&
    url.port !== '80' &&
    url.port !== '443' &&
    !isLoopbackHost(host)
  ) {
    pushSignal(
      signals,
      'odd-port',
      'medium',
      `Uses a non-standard port (${url.port}).`,
    )
  }

  if (payload.length > 200) {
    pushSignal(
      signals,
      'long-payload',
      'medium',
      'Decoded text is unusually long, which can hide tracking or redirect tricks.',
    )
  }

  // Hex / percent-encoded blobs that look obfuscated
  const encodedRuns = payload.match(/%[0-9a-f]{2}/gi) ?? []
  if (encodedRuns.length >= 8) {
    pushSignal(
      signals,
      'heavy-encoding',
      'medium',
      'Contains a lot of percent-encoding, which can obscure the real path.',
    )
  }

  if (signals.length === 0 && scheme === 'https') {
    pushSignal(
      signals,
      'https-ok',
      'low',
      'Looks like a normal https URL with no extra warning signs.',
    )
  }

  return finish(signals)
}

function mergeSignals(base: RiskSignal[], extra: RiskSignal[]): RiskSignal[] {
  const merged = [...base]
  for (const signal of extra) {
    if (merged.some((existing) => existing.id === signal.id)) continue
    merged.push(signal)
  }
  return merged
}

/**
 * Fold redirect findings into the lexical score.
 * If the hop check failed, keep the original rank and add a clear note.
 */
export function assessWithRedirects(
  rawPayload: string,
  redirect: RedirectCheck | null,
): RiskAssessment {
  const base = assessPayloadRisk(rawPayload)
  if (!redirect || redirect.status === 'skipped') {
    return base
  }

  const signals = [...base.signals.filter((s) => s.id !== 'https-ok')]

  if (redirect.status === 'blocked') {
    pushSignal(
      signals,
      'redirect-unresolved',
      'low',
      'Redirects could not be followed, so ranking uses the decoded text only.',
    )
    return finish(signals.length > 0 ? signals : base.signals)
  }

  const startHost = hostnameOfUrl(redirect.startUrl)
  const finalHost = hostnameOfUrl(redirect.finalUrl)
  const startScheme = schemeOfUrl(redirect.startUrl)
  const finalScheme = schemeOfUrl(redirect.finalUrl)
  const hopCount = Math.max(0, redirect.hops.length - 1)

  if (startHost && finalHost && startHost !== finalHost) {
    pushSignal(
      signals,
      'redirect-cross-host',
      'medium',
      `Redirects to a different host (${startHost} → ${finalHost}).`,
    )
  }

  if (startScheme === 'https' && finalScheme === 'http') {
    pushSignal(
      signals,
      'redirect-https-downgrade',
      'high',
      'Started on https but the final URL is http, so the visit would not stay encrypted.',
    )
  } else if (finalScheme === 'http' && hopCount > 0) {
    pushSignal(
      signals,
      'redirect-insecure-final',
      'medium',
      'The final URL after redirects uses http, not https.',
    )
  }

  if (hopCount >= 3) {
    pushSignal(
      signals,
      'redirect-many-hops',
      'medium',
      `Followed ${hopCount} redirects before the final URL.`,
    )
  }

  const finalRisk = assessPayloadRisk(redirect.finalUrl)
  const finalSignals = finalRisk.signals
    .filter((s) => s.id !== 'https-ok' && s.id !== 'plain-text')
    .map((s) => ({
      ...s,
      id: `final-${s.id}`,
      reason: `Final URL: ${s.reason}`,
    }))

  // Avoid repeating the same http warning already covered by redirect-insecure-final
  const filteredFinal = finalSignals.filter((s) => {
    if (s.id === 'final-insecure-http' && signals.some((x) => x.id === 'insecure-http' || x.id === 'redirect-insecure-final' || x.id === 'redirect-https-downgrade')) {
      return false
    }
    return true
  })

  const merged = mergeSignals(signals, filteredFinal)
  if (merged.length === 0) {
    pushSignal(
      merged,
      'https-ok',
      'low',
      'Looks like a normal https URL with no extra warning signs.',
    )
  }
  return finish(merged)
}

export function riskLevelLabel(level: RiskLevel): string {
  switch (level) {
    case 'high':
      return 'High risk'
    case 'medium':
      return 'Medium risk'
    default:
      return 'Low risk'
  }
}
