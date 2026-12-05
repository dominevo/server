/**
 * JoinSection — permit join: open the network for a window (optionally through one router, with an
 * install code when the network takes one), watch the countdown and who joined, close it early.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import type { MeshFeatures, MeshJoinState, MeshNode } from '@dominevo/types'
import { Section, SelectRow, useKitTheme, type SelectOption } from '@dominevo/viewer-kit'
import type { MeshApi } from './mesh-client.js'
import {
  defaultJoinSeconds,
  isRoutingRole,
  joinChoices,
  joinedCards,
  joinSecondsLeft,
  joinStageKey,
} from './mesh-model.js'
import { errorText } from './use-mesh.js'
import { JoinedCards } from './JoinedCards.js'
import { ActionButton, NodeStateDot } from './Z2mUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface JoinSectionProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly features: MeshFeatures
  readonly join: MeshJoinState
  readonly nodes: readonly MeshNode[]
  readonly clockOffsetMs: number
  readonly onChanged: () => void
}

const ANY_ROUTER = ''

export function JoinSection({
  api,
  networkId,
  features,
  join,
  nodes,
  clockOffsetMs,
  onChanged,
}: JoinSectionProps): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const [seconds, setSeconds] = useState(() => defaultJoinSeconds(features))
  const [via, setVia] = useState(ANY_ROUTER)
  const [installCode, setInstallCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(() => Date.now())

  useEffect(() => {
    if (!join.open) return
    const id = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [join.open])

  const left = join.open ? joinSecondsLeft(join.closesAt, tick + clockOffsetMs) : null
  const durationOptions = useMemo<readonly SelectOption<number>[]>(
    () => joinChoices(features).map((s) => ({ value: s, label: t('z2m.join.seconds', { n: s }) })),
    [features, t],
  )
  const routerOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: ANY_ROUTER, label: t('z2m.join.anyRouter') },
      ...nodes.flatMap((node) =>
        node.deviceId !== null && isRoutingRole(node.role)
          ? [{ value: String(node.deviceId), label: node.label }]
          : [],
      ),
    ],
    [nodes, t],
  )
  const takesInstallCode = features.credentialKinds.includes('install-code')

  const send = (durationS: number): void => {
    setBusy(true)
    setError(null)
    api
      .openJoin(networkId, {
        durationS,
        ...(durationS > 0 && features.supportsRouterJoin && via !== ANY_ROUTER
          ? { viaDeviceId: Number(via) }
          : {}),
        ...(durationS > 0 && takesInstallCode && installCode.trim() !== ''
          ? { credential: { kind: 'install-code', value: installCode.trim() } }
          : {}),
      })
      .then(
        () => {
          setInstallCode('')
          setBusy(false)
          onChanged()
        },
        (err: unknown) => {
          setBusy(false)
          setError(errorText(err))
        },
      )
  }

  const events = join.events ?? []
  const cards = useMemo(() => joinedCards(join.events, nodes), [join.events, nodes])
  return (
    <>
      <Section title={t('z2m.join.title')}>
        {join.open ? (
          <View style={styles.body}>
            <View style={styles.status}>
              <NodeStateDot state="online" />
              <Text style={[styles.line, { color: colors.foreground }]}>
                {left === null ? t('z2m.join.open') : t('z2m.join.countdown', { seconds: left })}
              </Text>
            </View>
            <ActionButton label={t('z2m.join.close')} disabled={busy} onPress={() => send(0)} />
          </View>
        ) : (
          <>
            <SelectRow
              label={t('z2m.join.duration')}
              options={durationOptions}
              value={seconds}
              onChange={setSeconds}
              last={!features.supportsRouterJoin && !takesInstallCode}
            />
            {features.supportsRouterJoin && routerOptions.length > 1 ? (
              <SelectRow
                label={t('z2m.join.via')}
                options={routerOptions}
                value={via}
                onChange={setVia}
                last={!takesInstallCode}
              />
            ) : null}
            {takesInstallCode ? (
              <TextInput
                value={installCode}
                onChangeText={setInstallCode}
                editable={!busy}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={t('z2m.join.installCode')}
                placeholderTextColor={colors.foregroundSubtle}
                accessibilityLabel={t('z2m.join.installCode')}
                style={[
                  styles.input,
                  {
                    color: colors.foreground,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              />
            ) : null}
            <View style={styles.body}>
              <ActionButton
                label={t('z2m.join.openAction')}
                icon="plus"
                tone="primary"
                disabled={busy}
                onPress={() => send(seconds)}
              />
            </View>
          </>
        )}
        {events.length > 0 ? (
          <View style={styles.events}>
            {events.map((event) => (
              <Text
                key={`${event.nodeKey}:${event.stage}:${event.at}`}
                style={[styles.hint, { color: colors.foregroundMuted }]}
              >
                {t('z2m.join.event', { node: event.label, stage: t(joinStageKey(event.stage)) })}
                {event.error === undefined ? '' : ` (${event.error})`}
              </Text>
            ))}
          </View>
        ) : null}
        {error !== null ? (
          <Text style={[styles.hint, styles.error, { color: colors.danger }]}>{error}</Text>
        ) : null}
      </Section>
      <JoinedCards
        api={api}
        networkId={networkId}
        features={features}
        cards={cards}
        onChanged={onChanged}
      />
    </>
  )
}

const styles = StyleSheet.create({
  body: { padding: SPACING.xl, gap: SPACING.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  line: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  input: {
    marginHorizontal: SPACING.xl,
    marginTop: SPACING.md,
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.lg,
    fontSize: TYPOGRAPHY.size.md,
  },
  events: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md, gap: SPACING.xs },
  hint: { fontSize: TYPOGRAPHY.size.sm },
  error: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md },
})
