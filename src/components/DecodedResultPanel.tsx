import { useEffect, useState } from 'react'
import {
  assessPayloadRisk,
  assessWithRedirects,
  riskLevelLabel,
  type RiskAssessment,
} from '../lib/riskSignals'
import {
  httpUrlFromPayload,
  resolvePayloadRedirects,
  type RedirectCheck,
  type RedirectHop,
} from '../lib/redirectResolve'

type DecodedResultPanelProps = {
  payload: string
  copied: boolean
  onCopy: () => void
}

function skippedRedirect(): RedirectCheck {
  return {
    status: 'skipped',
    reason: 'Redirect checks only run for http(s) destinations.',
  }
}

/** Shared success panel: destination + redirect check + risk rank (upload and camera). */
export function DecodedResultPanel({
  payload,
  copied,
  onCopy,
}: DecodedResultPanelProps) {
  const canCheckRedirects = httpUrlFromPayload(payload) !== null
  const [redirect, setRedirect] = useState<RedirectCheck | null>(
    canCheckRedirects ? null : skippedRedirect(),
  )
  const [checking, setChecking] = useState(canCheckRedirects)

  useEffect(() => {
    if (!httpUrlFromPayload(payload)) {
      return
    }

    let cancelled = false

    void resolvePayloadRedirects(payload).then((result) => {
      if (cancelled) return
      setRedirect(result)
      setChecking(false)
    })

    return () => {
      cancelled = true
    }
  }, [payload])

  const risk: RiskAssessment = checking
    ? assessPayloadRisk(payload)
    : assessWithRedirects(payload, redirect)

  return (
    <div className="result result--success" role="status">
      <div className="result__header">
        <h3>Decoded destination</h3>
        <span className="result__badge result__badge--success">Decoded</span>
      </div>
      <p className="result__url">{payload}</p>
      <div className="result__actions">
        <button type="button" className="btn" onClick={onCopy}>
          {copied ? 'Copied' : 'Copy text'}
        </button>
      </div>

      <RedirectPanel checking={checking} redirect={redirect} />

      <RiskPanel risk={risk} checking={checking} />

      <p className="result__note result__note--warn">
        Do not open this destination automatically. QRGuard only displays the
        decoded text so you can decide whether it is safe to visit.
      </p>
    </div>
  )
}

function RedirectPanel({
  checking,
  redirect,
}: {
  checking: boolean
  redirect: RedirectCheck | null
}) {
  if (!checking && redirect?.status === 'skipped') {
    return null
  }

  return (
    <div className="redirect" aria-label="Redirect check">
      <div className="redirect__header">
        <h4 className="redirect__title">Redirect check</h4>
      </div>

      {checking && (
        <p className="redirect__status">Checking redirects and final URL…</p>
      )}

      {!checking && redirect?.status === 'blocked' && (
        <>
          <p className="redirect__status redirect__status--blocked">
            {redirect.message}
          </p>
          {redirect.hops.length > 0 && <HopList hops={redirect.hops} />}
        </>
      )}

      {!checking && redirect?.status === 'ok' && (
        <>
          <p className="redirect__status">
            Final URL after {Math.max(0, redirect.hops.length - 1)} redirect
            {redirect.hops.length - 1 === 1 ? '' : 's'}:
          </p>
          <p className="result__url">{redirect.finalUrl}</p>
          <HopList hops={redirect.hops} />
        </>
      )}
    </div>
  )
}

function HopList({ hops }: { hops: RedirectHop[] }) {
  return (
    <ol className="redirect__hops">
      {hops.map((hop, index) => (
        <li key={`${hop.url}-${index}`}>
          <span className="redirect__hop-url">{hop.url}</span>
          <span className="redirect__hop-meta">
            {hop.status === null ? 'no status' : `HTTP ${hop.status}`}
            {hop.location ? ` → ${hop.location}` : ''}
          </span>
        </li>
      ))}
    </ol>
  )
}

function RiskPanel({
  risk,
  checking,
}: {
  risk: RiskAssessment
  checking: boolean
}) {
  const reasons =
    risk.signals.filter((s) => s.id !== 'https-ok').length > 0
      ? risk.signals.filter((s) => s.id !== 'https-ok')
      : risk.signals

  return (
    <div className={`risk risk--${risk.level}`} aria-label="Risk assessment">
      <div className="risk__header">
        <h4 className="risk__title">Risk rank</h4>
        <span className={`risk__badge risk__badge--${risk.level}`}>
          {riskLevelLabel(risk.level)}
        </span>
      </div>
      <p className="risk__score">
        Score {risk.score} / {risk.maxScore}
        {checking ? ' (redirect check still running)' : ''}
      </p>
      <p className="risk__summary">{risk.summary}</p>
      <ul className="risk__reasons">
        {reasons.map((signal) => (
          <li key={signal.id}>
            <span className="risk__signal-meta">
              {signal.level} · {signal.points} pts
            </span>
            {' — '}
            {signal.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}
