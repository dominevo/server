import type { NetConnectionStep, NetConnectionTest } from '@dominevo/types'
import {
  Badge,
  type BadgeVariant,
  Button,
  ErrorBox,
  useNetHostsTestConnection,
} from '@dominevo/ui-library'
import { Activity } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { useT } from '../i18n/index.js'
import { firstFailure, stepTone, testVerdict, type StepTone } from '../shared/file-view'
import { Fingerprint } from './Fingerprint'
import { messageOf, refusalText, type NetToolsT } from './lib/refusals'

export interface ConnectionTestTarget {
  readonly address: string
  readonly port: number
  readonly reachNodeId: string
  /** `null` = no sign-in picked. */
  readonly identityId: string | null
  /** Absent for a host that is not saved yet: no key is confirmed for it. */
  readonly hostId?: string
}

function badgeOf(tone: StepTone): BadgeVariant {
  switch (tone) {
    case 'success':
      return 'success'
    case 'warning':
      return 'warning'
    case 'danger':
      return 'danger'
    case 'muted':
      return 'neutral'
  }
}

const STEP_KEYS = {
  reach: 'connTest.step.reach',
  'host-key': 'connTest.step.hostKey',
  'sign-in': 'connTest.step.signIn',
} as const

/**
 * The "Test" of a host: reach, host key, sign-in — one named result per step, run from the host's own node.
 * A one-shot action (it saves nothing); the answer carries no secret. Sits beside the sign-in, in the
 * add-host dialog before saving and in the host's settings.
 */
export function ConnectionTest({ target }: { readonly target: ConnectionTestTarget }): JSX.Element {
  const { t } = useT()
  const test = useNetHostsTestConnection()
  const [result, setResult] = useState<NetConnectionTest | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const signature = `${target.address}|${target.port}|${target.reachNodeId}|${target.identityId ?? ''}|${target.hostId ?? ''}`

  // An answer belongs to what was tested: another address, port, node or sign-in clears it.
  useEffect(() => {
    setResult(null)
    setProblem(null)
  }, [signature])

  const run = (): void => {
    setResult(null)
    setProblem(null)
    test
      .mutateAsync({
        address: target.address,
        port: target.port,
        reachNodeId: target.reachNodeId,
        identityId: target.identityId,
        ...(target.hostId === undefined ? {} : { hostId: target.hostId }),
      })
      .then(setResult, (error: unknown) => setProblem(messageOf(error)))
  }

  const noAddress = target.address.trim().length === 0
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-foreground">{t('connTest.title')}</div>
        <Button variant="secondary" size="sm" disabled={test.isPending || noAddress} onClick={run}>
          <Activity className="h-4 w-4" aria-hidden="true" />
          {test.isPending ? t('connTest.running') : t('connTest.run')}
        </Button>
      </div>
      <p className="text-xs text-foreground-muted">
        {noAddress ? t('connTest.needAddress') : t('connTest.hint')}
      </p>
      {problem !== null ? <ErrorBox title={t('connTest.callFailed')} message={problem} /> : null}
      {result === null ? null : (
        <Steps result={result} t={t} needsSave={target.hostId === undefined} />
      )}
    </div>
  )
}

function Steps({
  result,
  t,
  needsSave,
}: {
  readonly result: NetConnectionTest
  /** An unsaved host has no pinned key, so its sign-in is never tried. */
  readonly needsSave: boolean
  readonly t: NetToolsT
}): JSX.Element {
  const verdict = testVerdict(result.steps)
  const failure = firstFailure(result.steps)
  return (
    <div className="space-y-2" aria-live="polite">
      <p
        className={
          verdict === 'passed'
            ? 'text-sm font-medium text-success'
            : verdict === 'failed'
              ? 'text-sm font-medium text-danger'
              : 'text-sm font-medium text-warning'
        }
      >
        {t(
          verdict === 'passed'
            ? 'connTest.verdict.passed'
            : verdict === 'failed'
              ? 'connTest.verdict.failed'
              : 'connTest.verdict.needsAttention',
        )}
        {failure === null ? null : ` — ${stepMessage(failure, t, needsSave)}`}
      </p>
      <ul className="space-y-2">
        {result.steps.map((step) => (
          <li key={step.step} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={badgeOf(stepTone(step))}>{outcomeLabel(step, t)}</Badge>
              <span className="font-medium text-foreground">{t(STEP_KEYS[step.step])}</span>
              {step.outcome === 'ok' && step.latencyMs !== null ? (
                <span className="text-xs text-foreground-muted">
                  {t('connTest.latency', { ms: Math.round(step.latencyMs) })}
                </span>
              ) : null}
              {step.outcome === 'ok' ? null : (
                <span className="min-w-0 text-xs text-foreground-muted">
                  {stepMessage(step, t, needsSave)}
                </span>
              )}
            </div>
            {step.hostKey !== null && step.outcome === 'failed' ? (
              <Fingerprint
                caption={t('connTest.presented')}
                hostKey={step.hostKey}
                danger={step.reason === 'host-key-changed'}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function outcomeLabel(step: NetConnectionStep, t: NetToolsT): string {
  return step.outcome === 'ok'
    ? t('connTest.ok')
    : step.outcome === 'skipped'
      ? t('connTest.skipped')
      : t('connTest.failed')
}

/** The named reason of a step, with the connector's detail when it gave one. */
function stepMessage(step: NetConnectionStep, t: NetToolsT, needsSave: boolean): string {
  if (needsSave && step.step === 'sign-in' && step.outcome === 'skipped')
    return t('connTest.saveFirst')
  const reason = refusalText(t, step.reason ?? 'failed')
  return step.detail === null || step.detail === '' ? reason : `${reason} (${step.detail})`
}
