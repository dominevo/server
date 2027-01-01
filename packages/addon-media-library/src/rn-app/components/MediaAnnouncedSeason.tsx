/**
 * MediaAnnouncedSeason — the card of a season that is only announced: what is known of it, and the
 * switch that asks to be told when it gets a date. The switch is the person's own notification, the
 * same one as on the Notifications tab, so a viewer without those draws none.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  Icon,
  ToggleRow,
  useAppRules,
  useKitTheme,
  type KitIconComponent,
} from '@dominevo/viewer-kit'
import type { MediaAnnouncedSeason as Announced } from '@dominevo/types'
import { announcedDay, announcedMonth, isDayOver } from '../media-absent.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaNotify } from '../use-media-notify.js'
import { useMediaT } from '../use-media-t.js'

/** The notification that says a season got its date. */
const DATED_KIND_ID = 'season-dated'

const Bell: KitIconComponent = ({ color }) => <Icon name="bell" size={18} color={color ?? ''} />

function DateNotice(): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const notify = useMediaNotify()
  const row = notify.rows.find(({ kind }) => kind.kindId === DATED_KIND_ID)
  // Not read is not "off": no switch until what it says is known.
  if (row === undefined || row.status === 'unread' || ToggleRow === undefined) return null
  return (
    <>
      <ToggleRow
        icon={Bell}
        label={t('media.announced.tell')}
        value={row.status === 'on'}
        onValueChange={(on) => notify.toggle(row, on)}
        haptic="action"
        disabled={row.rule?.readOnly === true}
        last
      />
      <Text style={[styles.note, { color: colors.foregroundMuted }]}>
        {t('media.announced.allSeries')}
      </Text>
    </>
  )
}

export function MediaAnnouncedSeason({
  season,
}: {
  readonly season: Announced
}): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const language = useMediaLanguage()
  const day = announcedDay(season.date, language)
  const isOut = season.date !== null && isDayOver(season.date, Date.now())
  const when =
    day !== null
      ? t(isOut ? 'media.announced.aired' : 'media.announced.day', { date: day })
      : season.date !== null
        ? t('media.announced.year', { year: season.date })
        : t('media.announced.unknown')
  const since =
    season.announcedAt === null
      ? null
      : t('media.announced.since', { month: announcedMonth(season.announcedAt, language) })
  const muted = { color: colors.foregroundMuted }
  return (
    <View
      testID="media-announced"
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <Text style={[styles.title, { color: colors.foreground }]}>
        {t('media.series.season', { number: season.seasonNumber })}
      </Text>
      <Text style={[styles.text, muted]}>{since === null ? when : `${since} ${when}`}</Text>
      {season.overview === null ? null : (
        <Text style={[styles.text, { color: colors.foreground }]}>{`“${season.overview}”`}</Text>
      )}
      {day === null && useAppRules !== undefined ? (
        <View style={[styles.notice, { borderTopColor: colors.border }]}>
          <DateNotice />
          <Text style={[styles.note, muted]}>{t('media.announced.note')}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: RADIUS.xl, padding: SPACING.lg, gap: SPACING.md },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  text: { fontSize: TYPOGRAPHY.size.md },
  notice: { borderTopWidth: 1, gap: SPACING.xs, paddingTop: SPACING.xs },
  note: { fontSize: TYPOGRAPHY.size.sm },
})
