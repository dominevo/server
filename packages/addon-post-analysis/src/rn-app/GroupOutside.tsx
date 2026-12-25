/**
 * GroupOutside — "Send from outside" on the page of a group one manages (planning#1600, D1200). The group's code is a
 * secret: the page asks only WHETHER there is one, reads it when the person shows or copies it, shows it until they
 * hide it or leave the app, and never writes it anywhere. The example on the screen always carries the mask; the real
 * code is in the copied text alone.
 */
import React, { useEffect, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  Icon,
  useCapClient,
  useConfirm,
  useHubUrl,
  useKitFrameActive,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import {
  EXAMPLES,
  MASK,
  MagicCodeSchema,
  NOTIFY_PATH,
  RevokedSchema,
  SendSummarySchema,
  exampleText,
  onlyAtHome,
  testOutcome,
  testWorked,
  type Example,
} from './group-outside.js'
import { groupProblem } from './group-problems.js'
import { useClipboard } from './kit-extras.js'
import { useNcRead } from './nc-api.js'
import { ActionButton, Block, BlockSkeleton, CardRow, Muted } from './NcUi.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY, controlHitSlop } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const CAP = 'notificationGroups'
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'
const TABS: Readonly<Record<Example, { readonly icon: string; readonly name: string }>> = {
  curl: { icon: 'terminal', name: 'curl' },
  json: { icon: 'braces', name: 'JSON' },
  javascript: { icon: 'code', name: 'JavaScript' },
}

export function GroupOutside({ groupId }: { readonly groupId: string }): React.JSX.Element {
  const t = useNcT()
  const client = useCapClient()
  const confirm = useConfirm()
  const notice = useNotice()
  const [busy, setBusy] = useState(false)
  /** Counts the codes issued here: the field starts again, hidden, for each. */
  const [issued, setIssued] = useState(0)
  const codeOf = async (): Promise<string | null> =>
    MagicCodeSchema.parse(await client.query(CAP, 'revealMagicCode', { groupId })).code
  // The answer kept is a yes or a no: the code itself is let go here.
  const has = useNcRead(`group-code:${groupId}`, async () => (await codeOf()) !== null)

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      notice({ title: t('app.groups.outside.failed'), message: groupProblem(err, t) })
    } finally {
      setBusy(false)
    }
  }
  /** A new code; the one it replaces stops. The answer carries it and it is not kept: the page shows it on request. */
  const issue = (): Promise<void> =>
    run(async () => {
      MagicCodeSchema.parse(await client.mutate(CAP, 'rotateMagicCode', { groupId }))
      setIssued((n) => n + 1)
      has.reload()
    })
  const change = async (): Promise<void> => {
    const ok = await confirm({
      title: t('app.groups.outside.changeTitle'),
      message: t('app.groups.outside.changeMessage'),
      confirmLabel: t('app.groups.outside.change'),
      destructive: true,
    })
    if (ok) await issue()
  }
  const turnOff = async (): Promise<void> => {
    const ok = await confirm({
      title: t('app.groups.outside.offTitle'),
      message: t('app.groups.outside.offMessage'),
      confirmLabel: t('app.groups.outside.off'),
      destructive: true,
    })
    if (!ok) return
    await run(async () => {
      RevokedSchema.parse(await client.mutate(CAP, 'revokeMagicCode', { groupId }))
      has.reload()
    })
  }

  if (has.data === undefined && has.error === null) return <BlockSkeleton />
  return (
    <>
      <Block title={t('app.groups.outside.title')}>
        <CardRow first>
          <View style={styles.stack}>
            {has.data === undefined ? (
              <>
                <Muted text={t('app.groups.outside.readFailed')} />
                <ActionButton label={t('app.retry')} icon="refresh-cw" onPress={has.reload} />
              </>
            ) : has.data ? (
              <>
                <Muted text={t('app.groups.outside.hint')} />
                <CodeField key={issued} codeOf={codeOf} />
                <View style={styles.row}>
                  <View style={styles.half}>
                    <ActionButton
                      dense
                      label={t('app.groups.outside.change')}
                      icon="refresh-cw"
                      disabled={busy}
                      onPress={() => void change()}
                    />
                  </View>
                  <View style={styles.half}>
                    <ActionButton
                      dense
                      label={t('app.groups.outside.off')}
                      icon="ban"
                      tone="danger-text"
                      disabled={busy}
                      onPress={() => void turnOff()}
                    />
                  </View>
                </View>
              </>
            ) : (
              <>
                <Muted text={t('app.groups.outside.none')} />
                <ActionButton
                  label={t('app.groups.outside.create')}
                  icon="key-round"
                  disabled={busy}
                  onPress={() => void issue()}
                />
              </>
            )}
          </View>
        </CardRow>
      </Block>
      {has.data === true ? <Examples groupId={groupId} codeOf={codeOf} /> : null}
    </>
  )
}

/** Copies a text that holds the code: read now, handed to the clipboard, not kept. */
function useCopyWithCode(
  codeOf: () => Promise<string | null>,
): (build: (code: string) => string) => Promise<void> {
  const t = useNcT()
  const notice = useNotice()
  const clipboard = useClipboard()
  return async (build) => {
    try {
      const code = await codeOf()
      const done = code !== null && (await clipboard.copy(build(code)))
      notice({ title: t(done ? 'app.groups.outside.copied' : 'app.groups.outside.copyFailed') })
    } catch (err) {
      notice({ title: t('app.groups.outside.copyFailed'), message: groupProblem(err, t) })
    }
  }
}

function CodeField({
  codeOf,
}: {
  readonly codeOf: () => Promise<string | null>
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const copy = useCopyWithCode(codeOf)
  const active = useKitFrameActive()
  const [shown, setShown] = useState<string | null>(null)
  // A code on the screen does not outlive the visit.
  useEffect(() => {
    if (!active) setShown(null)
  }, [active])
  const toggle = async (): Promise<void> => {
    if (shown !== null) {
      setShown(null)
      return
    }
    try {
      setShown(await codeOf())
    } catch (err) {
      notice({ title: t('app.groups.outside.failed'), message: groupProblem(err, t) })
    }
  }
  return (
    <View style={[styles.code, { backgroundColor: colors.background }]}>
      <Text
        style={[styles.codeText, { color: colors.foreground, fontFamily: MONO }]}
        numberOfLines={shown === null ? 1 : 3}
        selectable={shown !== null}
        accessibilityLabel={
          shown === null
            ? `${t('app.groups.outside.code')}. ${t('app.groups.outside.hidden')}`
            : undefined
        }
        testID="nc-group-code"
      >
        {shown ?? MASK + MASK}
      </Text>
      <Pressable
        onPress={() => void toggle()}
        hitSlop={controlHitSlop(ICON.lg)}
        accessibilityRole="button"
        accessibilityLabel={t(
          shown === null ? 'app.groups.outside.show' : 'app.groups.outside.hide',
        )}
        testID="nc-group-code-show"
      >
        <Icon
          name={shown === null ? 'eye' : 'eye-off'}
          size={ICON.lg}
          color={colors.foregroundMuted}
        />
      </Pressable>
      <Pressable
        onPress={() => void copy((code) => code)}
        hitSlop={controlHitSlop(ICON.lg)}
        accessibilityRole="button"
        accessibilityLabel={t('app.groups.outside.copyCode')}
        testID="nc-group-code-copy"
      >
        <Icon name="copy" size={ICON.lg} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  )
}

function Examples({
  groupId,
  codeOf,
}: {
  readonly groupId: string
  readonly codeOf: () => Promise<string | null>
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const client = useCapClient()
  const address = useHubUrl()(NOTIFY_PATH)
  const copy = useCopyWithCode(codeOf)
  const [example, setExample] = useState<Example>('curl')
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  )
  const words = {
    title: t('app.groups.outside.sample.title'),
    body: t('app.groups.outside.sample.body'),
  }
  const send = async (): Promise<void> => {
    setSending(true)
    setOutcome(null)
    try {
      const summary = SendSummarySchema.parse(
        await client.mutate(CAP, 'post', { groupId, message: words }),
      )
      setOutcome({ ok: testWorked(summary), text: testOutcome(summary, t) })
    } catch (err) {
      setOutcome({ ok: false, text: groupProblem(err, t) })
    } finally {
      setSending(false)
    }
  }
  return (
    <View style={styles.stack}>
      <Block title={t('app.groups.outside.example')}>
        <View style={[styles.tabs, { backgroundColor: colors.surfaceHover }]}>
          {EXAMPLES.map((name) => {
            const on = name === example
            const ink = on ? colors.primary : colors.foregroundMuted
            return (
              <Pressable
                key={name}
                onPress={() => setExample(name)}
                accessibilityRole="tab"
                accessibilityLabel={TABS[name].name}
                accessibilityState={{ selected: on }}
                testID={`nc-example-${name}`}
                style={[styles.tab, { borderBottomColor: on ? colors.primary : 'transparent' }]}
              >
                <Icon name={TABS[name].icon} size={ICON.sm} color={ink} />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabText,
                    {
                      color: ink,
                      fontWeight: on ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.regular,
                    },
                  ]}
                >
                  {TABS[name].name}
                </Text>
              </Pressable>
            )
          })}
        </View>
        <CardRow first>
          {example === 'json' ? (
            <Muted text={t('app.groups.outside.address', { address })} />
          ) : null}
          <Text
            style={[styles.example, { color: colors.foreground, fontFamily: MONO }]}
            testID="nc-example-text"
          >
            {exampleText(example, address, MASK, words)}
          </Text>
        </CardRow>
      </Block>
      {onlyAtHome(address) ? (
        <View style={styles.warn} testID="nc-example-home">
          <Icon name="house-wifi" size={ICON.md} color={colors.warning} />
          <View style={styles.half}>
            <Muted text={t('app.groups.outside.homeOnly')} />
          </View>
        </View>
      ) : null}
      <Muted text={t('app.groups.outside.exampleHint')} />
      <View style={styles.row}>
        <View style={styles.half}>
          <ActionButton
            dense
            label={t('app.groups.outside.copy')}
            icon="copy"
            onPress={() => void copy((code) => exampleText(example, address, code, words))}
          />
        </View>
        <View style={styles.half}>
          <ActionButton
            dense
            label={t('app.groups.outside.send')}
            icon="send"
            disabled={sending}
            onPress={() => void send()}
          />
        </View>
      </View>
      {outcome === null ? null : (
        <View accessibilityRole="alert" testID="nc-test-outcome">
          <Text style={[styles.outcome, { color: outcome.ok ? colors.success : colors.danger }]}>
            {outcome.text}
          </Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.lg },
  row: { flexDirection: 'row', gap: SPACING.md },
  half: { flex: 1, minWidth: 0 },
  code: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xl,
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
  },
  codeText: { flex: 1, minWidth: 0, fontSize: TYPOGRAPHY.size.md },
  tabs: { flexDirection: 'row' },
  tab: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    borderBottomWidth: 2,
  },
  tabText: { fontSize: TYPOGRAPHY.size.sm },
  example: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 19 },
  warn: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  outcome: { fontSize: TYPOGRAPHY.size.sm },
})
