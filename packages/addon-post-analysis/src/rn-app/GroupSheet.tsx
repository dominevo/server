/**
 * GroupSheet — one group's page, or the New group form (planning#1426, #1259). Everyone who belongs to the group sees
 * the mute for THIS phone and a link to the group's history. A manager (the hub served the row and did not refuse
 * editing) also sees who receives and the management form: a control is hidden from what the hub served, never
 * from a guess. A group the hub does not serve is "not available", not an empty page.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { SegmentedControl } from './kit24.js'
import { GroupAvatar } from './GroupAvatar.js'
import { GroupForm } from './GroupForm.js'
import { SheetFrame } from './SheetFrame.js'
import { useGroupWrites, type GroupsData } from './groups-api.js'
import {
  MUTE_CHOICES,
  currentMuteChoice,
  muteInputFor,
  type GroupRow,
  type MuteChoice,
} from './groups-model.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { errorText } from './nc-model.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

const MUTE_LABELS: Readonly<Record<MuteChoice, string>> = {
  off: 'app.groups.mute.off',
  '1h': 'app.groups.mute.h1',
  '8h': 'app.groups.mute.h8',
  tomorrow: 'app.groups.mute.tomorrow',
  forever: 'app.groups.mute.forever',
}

type Segment = MuteChoice | 'custom'

export function GroupSheet({
  target,
  data,
  onClose,
  onChanged,
  onOpenHistory,
}: {
  /** The group's id; `null` is the New group form. */
  readonly target: string | null
  readonly data: GroupsData
  readonly userId: string
  readonly onClose: () => void
  readonly onChanged: () => void
  readonly onOpenHistory: (groupId: string) => void
}): React.JSX.Element {
  const t = useNcT()
  if (target === null) {
    return (
      <SheetFrame title={t('app.groups.new')} onClose={onClose} testID="nc-group-new">
        <GroupForm
          instance={null}
          devices={data.devices}
          onSaved={() => {
            onChanged()
            onClose()
          }}
          onDeleted={onClose}
        />
      </SheetFrame>
    )
  }
  const row = [...data.lists.mine, ...data.lists.house].find((r) => r.id === target)
  if (row === undefined) {
    return (
      <SheetFrame title={t('app.groups.title')} onClose={onClose} testID="nc-group-missing">
        <Muted text={t('app.groups.notFound')} />
      </SheetFrame>
    )
  }
  const instance = data.instances.find((i) => i.id === target) ?? null
  return (
    <SheetFrame
      title={row.name}
      subtitle={row.manage ? t('app.groups.youManage') : t('app.groups.memberOnly')}
      onClose={onClose}
      testID="nc-group-page"
    >
      <GroupHead row={row} />
      {row.member ? (
        <MuteBlock row={row} phoneDeviceId={data.phoneDeviceId} onChanged={onChanged} />
      ) : null}
      <ActionButton
        label={t('app.groups.history')}
        icon="history"
        onPress={() => onOpenHistory(row.id)}
      />
      {row.manage && instance !== null ? (
        <GroupForm
          instance={instance}
          devices={data.devices}
          onSaved={onChanged}
          onDeleted={() => {
            onChanged()
            onClose()
          }}
        />
      ) : null}
    </SheetFrame>
  )
}

function GroupHead({ row }: { readonly row: GroupRow }): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.head}>
      <GroupAvatar look={row.look} name={row.name} size={56} />
      <View style={styles.headText}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={2}>
          {row.name}
        </Text>
        {row.unread === null || row.unread === 0 ? null : (
          <Text style={[styles.sub, { color: colors.foregroundSubtle }]}>
            {t('app.groups.unread', { count: row.unread })}
          </Text>
        )}
      </View>
    </View>
  )
}

function MuteBlock({
  row,
  phoneDeviceId,
  onChanged,
}: {
  readonly row: GroupRow
  readonly phoneDeviceId: number | null
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const notice = useNotice()
  const writes = useGroupWrites()
  const [busy, setBusy] = useState(false)
  if (phoneDeviceId === null) {
    return (
      <Block title={t('app.groups.mute.title')}>
        <CardRow first>
          <Muted text={t('app.groups.mute.unavailable')} />
        </CardRow>
      </Block>
    )
  }
  const now = Date.now()
  const stored = row.mute === null ? { muted: false, mutedUntil: null } : row.mute
  const current = currentMuteChoice(stored, now)
  const segment: Segment = current ?? 'custom'
  const options: readonly { readonly value: Segment; readonly label: string }[] = [
    ...MUTE_CHOICES.map((c) => ({ value: c, label: t(MUTE_LABELS[c]) })),
    ...(current === null && stored.mutedUntil !== null
      ? [{ value: 'custom' as const, label: new Date(stored.mutedUntil).toLocaleString(language) }]
      : []),
  ]
  const choose = async (next: Segment): Promise<void> => {
    if (next === 'custom' || busy) return
    setBusy(true)
    try {
      await writes.mute(phoneDeviceId, row.id, muteInputFor(next, Date.now()))
      onChanged()
    } catch (err) {
      notice({ title: t('app.groups.mute.failed'), message: errorText(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Block title={t('app.groups.mute.title')}>
      <CardRow first>
        <View style={styles.mute}>
          <SegmentedControl
            options={options}
            value={segment}
            // save-discard: a live device control (this phone's mute) acts at once, like the device's own switch
            onChange={(next) => void choose(next)}
            size="sm"
          />
          <Muted text={t('app.groups.mute.hint')} />
        </View>
      </CardRow>
    </Block>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  headText: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  sub: { fontSize: TYPOGRAPHY.size.sm },
  mute: { gap: SPACING.lg, flex: 1 },
})
