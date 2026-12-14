/**
 * HostStatus — the first block of a host page. A host that works is one line, "Ready", with Test; a host that
 * does not is the checklist of what it still needs (Reach, Fingerprint, Sign-in, Shares), each step with the
 * one action that moves it on. The test runs by itself when the page opens and again when the fingerprint, the
 * sign-in, the address, the port or the node changed; it is a one-shot read that saves nothing. The
 * fingerprint is confirmed here, in place, with the same check and trust calls as the check screen; only a
 * CHANGED fingerprint leads to that screen (the hard stop).
 */
import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { ActionButton, Block, CardRow, Fingerprint, Muted, Primary } from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText, refusalKey } from './net-model.js'
import type { NetConnectionTestRow, NetHostRow } from './net-schemas.js'
import { isHostReady, setupSteps, type SetupAction, type SetupStep } from './net-setup.js'
import { SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

type Phase =
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'done'; readonly test: NetConnectionTestRow }

export interface HostStatusProps {
  readonly host: NetHostRow
  /** The sha256 of the confirmed fingerprint, `null` when there is none. */
  readonly fingerprint: string | null
  /** Bumped when the sign-in was saved: the test runs again. */
  readonly signInRevision: number
  readonly onCheckFingerprint: () => void
  readonly onFixSignIn: () => void
  readonly onAddShare: () => void
  /** The fingerprint was confirmed on the hub. */
  readonly onChanged: () => void
}

export function HostStatus(props: HostStatusProps): React.JSX.Element {
  const { host, fingerprint, signInRevision, onChanged } = props
  const t = useNetT()
  const actions = useNetActions()
  const notice = useNotice()
  const { colors } = useKitTheme()
  const [phase, setPhase] = useState<Phase>({ kind: 'running' })
  const [nonce, setNonce] = useState(0)
  const [busy, setBusy] = useState(false)
  const signature = [
    host.address,
    host.terminal.port,
    host.reachNodeId,
    host.identityId ?? '',
    fingerprint ?? '',
    signInRevision,
    nonce,
  ].join('|')

  useEffect(() => {
    let live = true
    setPhase({ kind: 'running' })
    actions
      .testConnection({
        address: host.address,
        port: host.terminal.port,
        reachNodeId: host.reachNodeId,
        identityId: host.identityId,
        hostId: host.id,
      })
      .then(
        (test) => {
          if (live) setPhase({ kind: 'done', test })
        },
        (err: unknown) => {
          if (live) setPhase({ kind: 'failed', message: errorText(err) })
        },
      )
    return () => {
      live = false
    }
    // The test is re-asked when what it tests changed (the signature), not when the callbacks' identity does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  const test = phase.kind === 'done' ? phase.test : null
  const steps = setupSteps({
    test,
    pinned: fingerprint !== null,
    hasSignIn: host.identityId !== null,
    shareCount: host.shares.length,
    terminalOn: host.terminal.ssh,
    hasSftpShare: host.shares.some((share) => share.protocol === 'sftp'),
  })
  const ready = isHostReady(steps)
  const running = phase.kind === 'running'
  const presented = test?.steps.find((s) => s.step === 'host-key')?.hostKey ?? null

  const confirmFingerprint = (): void => {
    if (presented === null) return
    setBusy(true)
    actions.trustHostKey(host.id, host.terminal.port, presented.sha256).then(
      (result) => {
        setBusy(false)
        if (result.kind === 'refused') {
          notice({ title: t('net.key.trustRefused'), message: t(refusalKey(result.reason)) })
          return
        }
        onChanged()
      },
      (err: unknown) => {
        setBusy(false)
        notice({ title: t('net.key.trustRefused'), message: errorText(err) })
      },
    )
  }

  const run = (action: SetupAction): void => {
    if (action === 'confirm-fingerprint') confirmFingerprint()
    else if (action === 'check-fingerprint') props.onCheckFingerprint()
    else if (action === 'fix-sign-in') props.onFixSignIn()
    else if (action === 'add-share') props.onAddShare()
    else setNonce((n) => n + 1)
  }

  return (
    <Block
      title={t('net.status.title')}
      action={
        <ActionButton
          label={running ? t('net.test.running') : t('net.test.run')}
          icon="activity"
          disabled={running}
          onPress={() => setNonce((n) => n + 1)}
        />
      }
    >
      {phase.kind === 'failed' ? (
        <CardRow first>
          <Text style={[styles.problem, { color: colors.danger }]}>{t('net.test.callFailed')}</Text>
          <Muted text={phase.message} />
        </CardRow>
      ) : ready ? (
        <CardRow first>
          <StatusLine label={t('net.status.ready')} tone="success" />
        </CardRow>
      ) : (
        steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            first={index === 0}
            running={running}
            busy={busy}
            presented={
              step.id === 'fingerprint' && step.action === 'confirm-fingerprint' ? presented : null
            }
            onAction={run}
          />
        ))
      )}
    </Block>
  )
}

function StatusLine({
  label,
  tone,
}: {
  readonly label: string
  readonly tone: 'success' | 'warning' | 'danger' | 'muted'
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink =
    tone === 'success'
      ? colors.success
      : tone === 'warning'
        ? colors.warning
        : tone === 'danger'
          ? colors.danger
          : colors.foregroundMuted
  return <Text style={[styles.state, { color: ink }]}>{label}</Text>
}

const STEP_LABEL: Readonly<Record<SetupStep['id'], string>> = {
  reach: 'net.step.reach',
  fingerprint: 'net.step.fingerprint',
  signIn: 'net.step.signIn',
  shares: 'net.step.shares',
}

function actionLabelKey(step: SetupStep): string {
  switch (step.action) {
    case 'confirm-fingerprint':
      return 'net.action.confirmFingerprint'
    case 'check-fingerprint':
      return 'net.action.checkFingerprint'
    case 'fix-sign-in':
      return step.reason === 'no-sign-in' ? 'net.action.addSignIn' : 'net.action.fixSignIn'
    case 'add-share':
      return 'net.action.addShare'
    default:
      return 'net.retry'
  }
}

function StepRow({
  step,
  first,
  running,
  busy,
  presented,
  onAction,
}: {
  readonly step: SetupStep
  readonly first: boolean
  readonly running: boolean
  readonly busy: boolean
  readonly presented: { readonly keyType: string; readonly sha256: string } | null
  readonly onAction: (action: SetupAction) => void
}): React.JSX.Element {
  const t = useNetT()
  const tone =
    step.state === 'ok'
      ? 'success'
      : step.state === 'failed'
        ? 'danger'
        : step.state === 'todo'
          ? 'warning'
          : 'muted'
  const state =
    running && step.state === 'unknown'
      ? t('net.status.checking')
      : step.state === 'ok'
        ? t('net.test.ok')
        : step.state === 'failed'
          ? t('net.test.failed')
          : step.state === 'todo'
            ? t('net.status.todo')
            : t('net.status.waiting')
  const sentence =
    step.reason !== null
      ? t(refusalKey(step.reason))
      : step.id === 'shares' && step.state === 'todo'
        ? t('net.step.noShares')
        : null
  return (
    <CardRow first={first}>
      <View style={styles.head}>
        <Primary text={t(STEP_LABEL[step.id])} />
        <StatusLine label={state} tone={tone} />
      </View>
      {sentence === null ? null : <Muted text={sentence} />}
      {presented === null ? null : (
        <Fingerprint keyType={presented.keyType} sha256={presented.sha256} />
      )}
      {step.action === null ? null : (
        <ActionButton
          label={t(actionLabelKey(step))}
          tone={step.action === 'confirm-fingerprint' ? 'primary' : 'neutral'}
          disabled={busy || running}
          onPress={() => onAction(step.action ?? 'retry')}
        />
      )}
    </CardRow>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  state: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  problem: { fontSize: TYPOGRAPHY.size.md, paddingBottom: SPACING.sm },
})
