/**
 * ConnectionTestBlock — the "Test" of a host: reach (the port answers), host key (compared to the confirmed
 * key; unknown and changed are shown with the fingerprint the host presents) and sign-in (a listing of the
 * root with the stored sign-in). One named result per step. A one-shot action: it saves nothing, and the
 * answer carries no secret. Used beside a saved host's sign-in and in the host form before saving.
 */
import React, { useEffect, useState } from 'react'
import { stepTone, testVerdict, firstFailure } from '../shared/file-view.js'
import { ActionButton, Block, Fact, Fingerprint, Muted, ReadWarning } from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText, refusalKey } from './net-model.js'
import type { NetConnectionStepRow, NetConnectionTestRow } from './net-schemas.js'
import { useNetT } from './use-net-t.js'
import type { Translate } from './i18n/index.js'

export interface ConnectionTestTarget {
  readonly address: string
  readonly port: number
  readonly reachNodeId: string
  /** `null` = the host has no sign-in. */
  readonly identityId: string | null
  /** Absent for a host that is not saved yet: nothing is confirmed for it. */
  readonly hostId?: string
}

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'done'; readonly result: NetConnectionTestRow }

const STEP_LABELS: Readonly<Record<NetConnectionStepRow['step'], string>> = {
  reach: 'net.test.step.reach',
  'host-key': 'net.test.step.hostKey',
  'sign-in': 'net.test.step.signIn',
}

export function ConnectionTestBlock({
  target,
}: {
  readonly target: ConnectionTestTarget
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const signature = `${target.address}|${target.port}|${target.reachNodeId}|${target.identityId ?? ''}|${target.hostId ?? ''}`

  // An answer belongs to what was tested: changing the address, port, node or sign-in clears it.
  useEffect(() => setPhase({ kind: 'idle' }), [signature])

  const run = (): void => {
    setPhase({ kind: 'running' })
    actions
      .testConnection({
        address: target.address,
        port: target.port,
        reachNodeId: target.reachNodeId,
        identityId: target.identityId,
        ...(target.hostId === undefined ? {} : { hostId: target.hostId }),
      })
      .then(
        (result) => setPhase({ kind: 'done', result }),
        (err: unknown) => setPhase({ kind: 'failed', message: errorText(err) }),
      )
  }

  const running = phase.kind === 'running'
  return (
    <Block title={t('net.test.title')}>
      <ActionButton
        label={running ? t('net.test.running') : t('net.test.run')}
        icon="activity"
        disabled={running || target.address.trim().length === 0}
        onPress={run}
      />
      {phase.kind === 'idle' || running ? <Muted text={t('net.test.hint')} /> : null}
      {phase.kind === 'failed' ? (
        <ReadWarning
          tone="danger"
          title={t('net.test.callFailed')}
          message={phase.message}
          onRetry={run}
        />
      ) : null}
      {phase.kind === 'done' ? (
        <Result result={phase.result} t={t} needsSave={target.hostId === undefined} />
      ) : null}
    </Block>
  )
}

function Result({
  result,
  t,
  needsSave,
}: {
  readonly result: NetConnectionTestRow
  readonly t: Translate
  /** An unsaved host has no pinned key, so its sign-in is never tried. */
  readonly needsSave: boolean
}): React.JSX.Element {
  const verdict = testVerdict(result.steps)
  const failure = firstFailure(result.steps)
  return (
    <>
      {verdict === 'passed' ? (
        <Muted text={t('net.test.verdict.passed')} />
      ) : (
        <ReadWarning
          tone={verdict === 'failed' ? 'danger' : 'warning'}
          title={t(
            verdict === 'failed' ? 'net.test.verdict.failed' : 'net.test.verdict.needsAttention',
          )}
          message={failure === null ? '' : stepMessage(failure, t, needsSave)}
        />
      )}
      {result.steps.map((step) => (
        <React.Fragment key={step.step}>
          <Fact label={t(STEP_LABELS[step.step])} value={stepValue(step, t, needsSave)} />
          {step.hostKey !== null && step.outcome === 'failed' ? (
            <Fingerprint keyType={step.hostKey.keyType} sha256={step.hostKey.sha256} />
          ) : null}
        </React.Fragment>
      ))}
    </>
  )
}

function stepValue(step: NetConnectionStepRow, t: Translate, needsSave: boolean): string {
  const tone = stepTone(step)
  if (tone === 'success')
    return step.latencyMs === null
      ? t('net.test.ok')
      : `${t('net.test.ok')} · ${t('net.test.latency', { ms: Math.round(step.latencyMs) })}`
  if (tone === 'muted') return `${t('net.test.skipped')} · ${stepMessage(step, t, needsSave)}`
  return `${t('net.test.failed')} · ${stepMessage(step, t, needsSave)}`
}

/** The named reason of a step, plus the detail the connector gave when there is one. */
function stepMessage(step: NetConnectionStepRow, t: Translate, needsSave: boolean): string {
  if (needsSave && step.step === 'sign-in' && step.outcome === 'skipped')
    return t('net.test.saveFirst')
  const reason = t(refusalKey(step.reason ?? 'failed'))
  return step.detail === null || step.detail === '' ? reason : `${reason} (${step.detail})`
}
