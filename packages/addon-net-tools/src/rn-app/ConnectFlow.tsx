/**
 * ConnectFlow — the first connection to a machine, three steps on one pushed screen: the address (does it
 * answer), the sign-in, and the plain question "Is this the right machine?". Nothing is saved before the tap
 * on the last step; that tap saves the sign-in and the machine, confirms the code the person read (and only
 * that one), then tries the sign-in. A refused sign-in returns to step 2 on the saved machine; a code that
 * changed is a hard warning with no way on from here.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  Icon,
  Section,
  SelectRow,
  SheetHeader,
  SheetModal,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { ProblemDetails } from './NetProblem.js'
import {
  ActionButton,
  Block,
  CardRow,
  Field,
  Fingerprint,
  Muted,
  Primary,
  PushedFrame,
  ReadWarning,
} from './NetUi.js'
import { useNetActions } from './net-api.js'
import {
  accessReady,
  addressReady,
  connectHostDraft,
  connectIdentityDraft,
  connectName,
  CONNECT_STEPS,
  NEW_CONNECT_DRAFT,
  reachOutcome,
  sameHostKey,
  signInOutcome,
  type ConnectDraft,
  type ConnectStep,
} from './net-connect.js'
import {
  draftOf,
  identityLabel,
  NO_SIGN_IN,
  parseSystem,
  portOf,
  reachNodeOptions,
  toCreateBody,
  toIdentityBody,
  toUpdateBody,
} from './net-model.js'
import { problemOf, problemOfError, type Problem } from './net-problem.js'
import {
  NET_HOST_SYSTEMS,
  type HostKey,
  type NetHostRow,
  type NetIdentityRow,
  type NetNodeDirectory,
} from './net-schemas.js'
import { ICON, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface ConnectFlowProps {
  readonly identities: readonly NetIdentityRow[]
  readonly directory: NetNodeDirectory | undefined
  /** Left without a working machine; `saved` says one was written all the same (the lists are stale). */
  readonly onClose: (saved: boolean) => void
  /** The machine is saved, confirmed and its sign-in works. */
  readonly onDone: (host: NetHostRow) => void
}

/** What the flow wrote on the hub so far: a second try updates these instead of writing twins. */
interface Written {
  readonly identityId: string | null
  readonly host: NetHostRow | null
}

type Stop = 'silent' | 'refused' | 'differs' | 'changed' | null

export function ConnectFlow({
  identities,
  directory,
  onClose,
  onDone,
}: ConnectFlowProps): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const actions = useNetActions()
  const [step, setStep] = useState<ConnectStep>('address')
  const [draft, setDraft] = useState<ConnectDraft>(NEW_CONNECT_DRAFT)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<HostKey | null>(null)
  const [stop, setStop] = useState<Stop>(null)
  const [stopDetail, setStopDetail] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [written, setWritten] = useState<Written>({ identityId: null, host: null })
  const [advanced, setAdvanced] = useState(false)

  const patch = (change: Partial<ConnectDraft>): void => {
    setDraft((d) => ({ ...d, ...change }))
    setStop(null)
    setProblem(null)
  }
  const name = connectName(draft)
  const port = portOf(draft.port) ?? 22
  const nodeOptions = reachNodeOptions(directory, draft.reachNodeId)
  const fail = (err: unknown): void => setProblem(problemOfError('connect', err))
  const run = (work: () => Promise<void>): void => {
    setBusy(true)
    setProblem(null)
    work()
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const askAddress = (): void =>
    run(async () => {
      setStop(null)
      const test = await actions.testConnection({
        address: draft.address.trim(),
        port,
        reachNodeId: draft.reachNodeId,
      })
      const outcome = reachOutcome(test)
      if (outcome.kind === 'silent') {
        setStop('silent')
        setStopDetail(outcome.detail)
        return
      }
      setShown(outcome.hostKey)
      setStep('access')
    })

  /** The sign-in the machine uses: the saved one picked, or the typed one written to the hub's keychain. */
  const writeSignIn = async (): Promise<string> => {
    if (draft.signIn === 'saved') return draft.identityId
    const saved = await actions.saveIdentity(
      toIdentityBody(connectIdentityDraft(draft, written.identityId)),
    )
    setWritten((w) => ({ ...w, identityId: saved.id }))
    return saved.id
  }

  /** Tries the sign-in on the saved, confirmed machine and ends the flow when it is accepted. */
  const trySignIn = async (host: NetHostRow, identityId: string): Promise<void> => {
    const test = await actions.testConnection({
      address: host.address,
      port: host.terminal.port,
      reachNodeId: host.reachNodeId,
      identityId,
      hostId: host.id,
    })
    const outcome = signInOutcome(test)
    if (outcome.kind === 'ready') return onDone(host)
    if (outcome.kind === 'key-changed') return setStop('changed')
    if (outcome.kind === 'refused') {
      setStop('refused')
      setStopDetail(outcome.detail)
      setStep('access')
      return
    }
    setProblem(problemOf('connect', outcome.reason, outcome.detail))
  }

  /** Step 2 on a machine already saved (its sign-in was refused): write the new sign-in and try again. */
  const retrySignIn = (host: NetHostRow): void =>
    run(async () => {
      setStop(null)
      const identityId = await writeSignIn()
      const current =
        host.identityId === identityId
          ? host
          : ((await actions.updateHost(toUpdateBody(host, { ...draftOf(host), identityId }))) ??
            host)
      setWritten((w) => ({ ...w, host: current }))
      await trySignIn(current, identityId)
    })

  /** The explicit tap of step 3: save, confirm the code that was read, then try the sign-in. */
  const confirm = (key: HostKey): void =>
    run(async () => {
      const identityId = await writeSignIn()
      const host =
        written.host ??
        (await actions.createHost(toCreateBody(connectHostDraft(draft, identityId))))
      setWritten((w) => ({ ...w, host }))
      const check = await actions.checkHostKey(host.id, host.terminal.port)
      if (check.state === 'changed') return setStop('changed')
      if (check.state === 'unreachable') {
        setStop('silent')
        setStopDetail(check.detail)
        return
      }
      if (check.state === 'unknown') {
        if (!sameHostKey(key, check.presented)) return setStop('differs')
        const trust = await actions.trustHostKey(host.id, host.terminal.port, key.sha256)
        if (trust.kind === 'refused') {
          if (trust.reason === 'not-presented') return setStop('differs')
          return setProblem(problemOf('connect', trust.reason, null))
        }
      }
      await trySignIn(host, identityId)
    })

  const leave = (): void => onClose(written.host !== null)
  const back = (): void => {
    if (step === 'address' || written.host !== null) return leave()
    setStop(null)
    setProblem(null)
    setStep(step === 'confirm' ? 'access' : 'address')
  }

  const hard = stop === 'changed' || stop === 'differs'
  const footer = hard ? (
    <ActionButton label={t('net.problem.close')} onPress={leave} />
  ) : step === 'address' ? (
    <ActionButton
      label={stop === 'silent' ? t('net.connect.retry') : t('net.connect.next')}
      tone="primary"
      disabled={busy || !addressReady(draft)}
      onPress={askAddress}
    />
  ) : step === 'access' ? (
    <ActionButton
      label={stop === 'refused' ? t('net.connect.retry') : t('net.connect.continue')}
      tone="primary"
      disabled={busy || !accessReady(draft)}
      onPress={() => {
        if (written.host !== null) return retrySignIn(written.host)
        setStop(null)
        setStep('confirm')
      }}
    />
  ) : (
    <>
      <ActionButton label={t('net.connect.confirm.unsure')} disabled={busy} onPress={leave} />
      {shown === null ? null : (
        <ActionButton
          label={t('net.connect.confirm.yes')}
          icon="check"
          tone="primary"
          disabled={busy}
          onPress={() => confirm(shown)}
        />
      )}
    </>
  )

  const answers = (
    <View style={styles.answers}>
      <Icon name="check" size={ICON.md} color={colors.success} />
      <Text style={[styles.answersText, { color: colors.foreground }]}>
        {t('net.connect.answers', { host: name })}
      </Text>
    </View>
  )

  return (
    <PushedFrame
      title={t('net.connect.title')}
      subtitle={t('net.connect.step', { n: CONNECT_STEPS.indexOf(step) + 1 })}
      onClose={back}
      testID="net-connect"
      footer={footer}
    >
      {hard ? (
        <ReadWarning
          tone="danger"
          title={t(stop === 'changed' ? 'net.key.changedTitle' : 'net.connect.differs.title')}
          message={t(stop === 'changed' ? 'net.key.changedBody' : 'net.connect.differs.body')}
        />
      ) : step === 'address' ? (
        <>
          <Question text={t('net.connect.address.question')} />
          <Field
            label={t('net.host.address')}
            hint={t('net.connect.address.hint')}
            value={draft.address}
            onChangeText={(address) => patch({ address })}
          />
          <Field
            label={t('net.connect.name')}
            hint={t('net.connect.nameHint')}
            value={draft.label}
            onChangeText={(label) => patch({ label })}
          />
          {stop === 'silent' ? (
            <View style={styles.stack}>
              <ReadWarning
                title={t('net.connect.silent.title', { address: draft.address.trim() })}
                message={t('net.connect.silent.body')}
              />
              {stopDetail === null ? null : <ProblemDetails detail={stopDetail} />}
            </View>
          ) : null}
          <Section>
            <Pressable
              onPress={() => setAdvanced(true)}
              accessibilityRole="button"
              style={styles.advanced}
              testID="net-connect-advanced"
            >
              <View style={styles.advancedText}>
                <Primary text={t('net.connect.advanced')} />
                <Muted
                  text={t('net.connect.advancedSummary', {
                    port: draft.port,
                    system: t(`net.system.${draft.system}`),
                  })}
                />
              </View>
              <Icon name="chevron-right" size={ICON.md} color={colors.foregroundMuted} />
            </Pressable>
          </Section>
        </>
      ) : step === 'access' ? (
        <>
          <Question text={t('net.connect.access.question')} />
          {answers}
          {written.host === null ? null : <Muted text={t('net.connect.savedNote')} />}
          {draft.signIn === 'saved' ? (
            <Section>
              <SelectRow
                label={t('net.connect.saved')}
                options={[
                  { value: NO_SIGN_IN, label: t('net.connect.pickSaved') },
                  ...identities.map((i) => ({ value: i.id, label: identityLabel(i) })),
                ]}
                value={draft.identityId}
                onChange={(identityId) => patch({ identityId })}
                last
              />
            </Section>
          ) : (
            <>
              <Field
                label={t('net.connect.username')}
                value={draft.username}
                onChangeText={(username) => patch({ username })}
              />
              {draft.method === 'password' ? (
                <Field
                  label={t('net.connect.password')}
                  secure
                  hint={t('net.connect.passwordHint')}
                  value={draft.password}
                  onChangeText={(password) => patch({ password })}
                  {...(stop === 'refused' ? { error: t('net.connect.refused') } : {})}
                />
              ) : (
                <>
                  <Field
                    label={t('net.connect.privateKey')}
                    multiline
                    value={draft.privateKey}
                    onChangeText={(privateKey) => patch({ privateKey })}
                    {...(stop === 'refused' ? { error: t('net.connect.refused') } : {})}
                  />
                  <Field
                    label={t('net.connect.passphrase')}
                    secure
                    value={draft.passphrase}
                    onChangeText={(passphrase) => patch({ passphrase })}
                  />
                </>
              )}
            </>
          )}
          {stop === 'refused' && draft.signIn === 'saved' ? (
            <ReadWarning title={t('net.connect.refused')} message="" />
          ) : null}
          <View style={styles.links}>
            {draft.signIn === 'new' ? (
              <ActionButton
                label={t(
                  draft.method === 'password' ? 'net.connect.useKey' : 'net.connect.usePassword',
                )}
                icon="key"
                onPress={() => patch({ method: draft.method === 'password' ? 'key' : 'password' })}
              />
            ) : null}
            {identities.length === 0 ? null : (
              <ActionButton
                label={t(draft.signIn === 'new' ? 'net.connect.useSaved' : 'net.connect.useNew')}
                onPress={() => patch({ signIn: draft.signIn === 'new' ? 'saved' : 'new' })}
              />
            )}
          </View>
        </>
      ) : (
        <>
          <Question text={t('net.connect.confirm.question')} />
          {answers}
          {shown === null ? (
            <ReadWarning title={t('net.connect.confirm.noKey')} message="" />
          ) : (
            <>
              <Muted text={t('net.connect.confirm.body')} />
              <Block title={t('net.connect.confirm.code')}>
                <CardRow first>
                  <Fingerprint keyType={shown.keyType} sha256={shown.sha256} />
                </CardRow>
              </Block>
              <Muted text={t('net.connect.confirm.after')} />
            </>
          )}
          {stop === 'silent' ? (
            <ReadWarning
              title={t('net.connect.silent.title', { address: draft.address.trim() })}
              message={t('net.connect.silent.body')}
            />
          ) : null}
        </>
      )}
      {problem === null ? null : (
        <View style={styles.stack}>
          <ReadWarning title={t(problem.titleKey)} message={t(problem.bodyKey)} />
          {problem.detail === null ? null : <ProblemDetails detail={problem.detail} />}
        </View>
      )}
      <SheetModal
        visible={advanced}
        onClose={() => setAdvanced(false)}
        sheetStyle={{ backgroundColor: colors.background }}
        testID="net-connect-advanced-sheet"
      >
        <SheetHeader title={t('net.connect.advanced')} onClose={() => setAdvanced(false)} />
        <View style={styles.sheet}>
          <Field
            label={t('net.host.sshPort')}
            numeric
            value={draft.port}
            onChangeText={(next) => patch({ port: next })}
            {...(portOf(draft.port) === null ? { error: t('net.host.badPort') } : {})}
          />
          <Section>
            <SelectRow
              label={t('net.host.system')}
              options={NET_HOST_SYSTEMS.map((value) => ({
                value,
                label: t(`net.system.${value}`),
              }))}
              value={draft.system}
              onChange={(value) => patch({ system: parseSystem(value) })}
              last={nodeOptions.length <= 1}
            />
            {nodeOptions.length > 1 ? (
              <SelectRow
                label={t('net.host.reachedFrom')}
                options={nodeOptions}
                value={draft.reachNodeId}
                onChange={(reachNodeId) => patch({ reachNodeId })}
                last
              />
            ) : null}
          </Section>
          <ActionButton
            label={t('net.connect.advancedDone')}
            tone="primary"
            onPress={() => setAdvanced(false)}
          />
        </View>
      </SheetModal>
    </PushedFrame>
  )
}

function Question({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return <Text style={[styles.question, { color: colors.foreground }]}>{text}</Text>
}

const styles = StyleSheet.create({
  question: { fontSize: TYPOGRAPHY.size.xl, fontWeight: TYPOGRAPHY.weight.bold },
  stack: { gap: SPACING.md },
  answers: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  answersText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  advanced: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.lg,
  },
  advancedText: { flex: 1, gap: SPACING.xs },
  links: { alignItems: 'flex-start', gap: SPACING.md },
  sheet: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
