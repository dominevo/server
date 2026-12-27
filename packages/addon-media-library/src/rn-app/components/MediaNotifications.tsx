/**
 * MediaNotifications — the Notifications tab: what Media may tell the person signed in, one switch per
 * kind, then the hour of the summaries and the phones they go to. It names no kind: the rows, their
 * words and their order are what Media declares, so a kind that is offered later is here by itself.
 *
 * What could not be read is said, never drawn as "off".
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  ErrorState,
  RuleForm,
  Section,
  SkeletonBox,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { adminOnlyTail, type NotifyRow } from '../media-notify-model.js'
import { useMediaNotify } from '../use-media-notify.js'
import { useMediaT } from '../use-media-t.js'
import type { Translate } from '../i18n/index.js'
import { MediaNotifyRow } from './MediaNotifyRow.js'
import { MediaNotifyShared } from './MediaNotifyShared.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export function MediaNotifications(): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const notify = useMediaNotify()
  const [openKind, setOpenKind] = useState<string | null>(null)
  const { view, rows } = notify
  if (ErrorState === undefined || RuleForm === undefined) return null
  if (view.status === 'pending')
    return (
      <Section title={t('media.notify.title')} testID="media-notify-pending">
        <View style={styles.skeleton}>
          <SkeletonBox />
        </View>
      </Section>
    )
  if (view.status === 'failed')
    return (
      <ErrorState
        title={t('media.notify.failed')}
        body={t('media.notify.failedBody')}
        onRetry={notify.retry}
        fill={false}
        testID="media-notify-failed"
      />
    )
  if (view.status === 'absent')
    return <EmptyState icon="bell" title={t('media.notify.absent')} fill={false} />
  const opened = rows.find(({ kind }) => kind.kindId === openKind)
  const muted = { color: colors.foregroundMuted }
  const isIncomplete = view.incomplete || notify.phonesStatus === 'failed'
  return (
    <View style={styles.body}>
      {/* save-discard: the person's own notification switches, each acts at once and goes back when the hub did not take it */}
      <Section title={t('media.notify.title')} testID="media-notify-kinds">
        {rows.map((row, index) => (
          <MediaNotifyRow
            key={row.kind.kindId}
            row={row}
            targetOptions={notify.targetOptions}
            last={index === rows.length - 1}
            onToggle={(on) => notify.toggle(row, on)}
            onOpen={() => setOpenKind(row.kind.kindId)}
          />
        ))}
      </Section>
      <View style={styles.shared}>
        <MediaNotifyShared notify={notify} />
        <Text style={[styles.note, muted]}>{audienceText(t, rows)}</Text>
      </View>
      {isIncomplete ? (
        <View style={styles.incomplete} testID="media-notify-incomplete">
          <Text style={[styles.note, muted]}>{t('media.notify.incomplete')}</Text>
          <View style={styles.retry}>
            <MediaOutlineButton
              icon="rotate-cw"
              label={t('media.common.retry')}
              testID="media-notify-retry"
              onPress={notify.retry}
            />
          </View>
        </View>
      ) : null}
      {opened === undefined ? null : (
        <RuleForm
          visible
          kind={opened.kind}
          rule={notify.opened(opened)}
          targetOptions={notify.targetOptions}
          words={{ editTitle: opened.kind.label, newTitle: opened.kind.label }}
          onSave={(draft) => notify.saveOpened(opened, draft)}
          onClose={() => setOpenKind(null)}
        />
      )}
    </View>
  )
}

/** Whom they are for: the person, and which of the last ones only an administrator is offered. */
function audienceText(t: Translate, rows: readonly NotifyRow[]): string {
  const count = adminOnlyTail(rows)
  const onlyYou = t('media.notify.onlyYou')
  if (count === 0) return onlyYou
  const last = count === 2 ? t('media.notify.adminLastTwo') : t('media.notify.adminLast', { count })
  return `${onlyYou} ${last}`
}

/** About five rows, so the page does not jump when they come. */
const SKELETON_HEIGHT = 300

const styles = StyleSheet.create({
  body: { gap: SPACING.xl },
  shared: { gap: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.sm },
  incomplete: { gap: SPACING.md },
  retry: { flexDirection: 'row', paddingHorizontal: SPACING.sm },
  skeleton: { height: SKELETON_HEIGHT },
})
