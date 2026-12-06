/**
 * TargetsTab — the person's own notifiers: create one from a kind, edit, turn on or off, send a test,
 * delete. Rows come from the notifier instances the hub serves for them and every write re-checks that
 * the row is theirs (`nc-target-writes`). The on/off switch is instant, as it is in the viewer; the form
 * behind Edit is a draft with Save and Discard.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useConfirm, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { errorText, type NcTargetInstance } from './nc-model.js'
import { useNcTargetKinds, useNcTargetWrites, type NcData } from './nc-api.js'
import type { NcTestOutcome } from './nc-target-writes.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SectionRoot,
} from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { TargetEditor } from './TargetEditor.js'
import { useNcT } from './use-nc-t.js'

type Editing = { readonly target: NcTargetInstance | null } | null

export function TargetsTab({
  notifiers,
  userId,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly userId: string
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useNotice()
  const kinds = useNcTargetKinds()
  const writes = useNcTargetWrites(userId)
  const [editing, setEditing] = useState<Editing>(null)
  const [outcome, setOutcome] = useState<{ id: string; result: NcTestOutcome } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const title = t('app.sections.targets')
  if (notifiers.error !== null) {
    return (
      <SectionRoot title={title}>
        <ReadWarning
          title={t('app.targets.loadFailed')}
          message={notifiers.error}
          onRetry={notifiers.reload}
        />
      </SectionRoot>
    )
  }
  if (notifiers.data === undefined) {
    return (
      <SectionRoot title={title}>
        <BlockSkeleton />
      </SectionRoot>
    )
  }

  const guarded = async (id: string, run: () => Promise<void>): Promise<void> => {
    setBusyId(id)
    try {
      await run()
      notifiers.reload()
    } catch (err) {
      notice({ title: t('app.write.failedTitle'), message: errorText(err) })
    } finally {
      setBusyId(null)
    }
  }
  // save-discard: instant on/off of one own notifier, parity with the viewer screen it replaces (planning#675)
  const toggle = (n: NcTargetInstance): Promise<void> =>
    guarded(n.id, () => writes.setEnabled(n.id, n.enabled === false))
  const test = async (n: NcTargetInstance): Promise<void> => {
    setOutcome(null)
    setBusyId(n.id)
    try {
      setOutcome({ id: n.id, result: await writes.test(n.id) })
    } catch (err) {
      notice({ title: t('app.write.failedTitle'), message: errorText(err) })
    } finally {
      setBusyId(null)
    }
  }
  const remove = async (n: NcTargetInstance): Promise<void> => {
    const agreed = await confirm({
      title: t('app.targets.deleteTitle'),
      message: t('app.targets.deleteMessage', { name: n.name }),
      confirmLabel: t('app.rules.delete'),
      destructive: true,
    })
    if (agreed) await guarded(n.id, () => writes.remove(n.id))
  }
  const outcomeText = (result: NcTestOutcome): string =>
    result.kind === 'ok'
      ? t('app.targets.testOk')
      : result.kind === 'untestable'
        ? t('app.targets.testUnavailable')
        : (result.error ?? t('app.targets.testFail'))

  const canCreate = kinds.data !== undefined && kinds.data.length > 0
  return (
    <SectionRoot
      title={title}
      subtitle={t('app.targets.subtitle', { count: notifiers.data.length })}
      actions={
        canCreate
          ? [
              {
                id: 'new',
                icon: 'plus',
                label: t('app.targets.new'),
                onPress: () => setEditing({ target: null }),
              },
            ]
          : []
      }
    >
      <View style={styles.stack}>
        <Block title={t('app.targets.title')}>
          {notifiers.data.length === 0 ? (
            <CardRow first>
              <Muted text={t('app.targets.none')} />
            </CardRow>
          ) : (
            notifiers.data.map((n, i) => (
              <CardRow key={n.id} first={i === 0}>
                <View style={styles.grow}>
                  <Primary text={n.name} />
                  <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>{n.kind}</Text>
                  {outcome?.id === n.id ? <Muted text={outcomeText(outcome.result)} /> : null}
                  <View style={styles.actions}>
                    <ActionButton
                      label={
                        n.enabled === false ? t('app.targets.turnOn') : t('app.targets.turnOff')
                      }
                      disabled={busyId === n.id}
                      onPress={() => void toggle(n)}
                    />
                    <ActionButton
                      label={t('app.targets.test')}
                      disabled={busyId === n.id}
                      onPress={() => void test(n)}
                    />
                    <ActionButton
                      label={t('app.edit')}
                      disabled={kinds.data === undefined || busyId === n.id}
                      onPress={() => setEditing({ target: n })}
                    />
                    <ActionButton
                      label={t('app.rules.delete')}
                      tone="danger"
                      disabled={busyId === n.id}
                      onPress={() => void remove(n)}
                    />
                  </View>
                </View>
                <Pill
                  label={n.enabled === false ? t('app.off') : t('app.on')}
                  tone={n.enabled === false ? 'neutral' : 'success'}
                />
              </CardRow>
            ))
          )}
        </Block>
        {kinds.error !== null ? <Muted text={kinds.error} /> : null}
        {editing !== null && kinds.data !== undefined ? (
          <TargetEditor
            kinds={kinds.data}
            target={editing.target}
            writes={writes}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null)
              notifiers.reload()
            }}
          />
        ) : null}
      </View>
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
