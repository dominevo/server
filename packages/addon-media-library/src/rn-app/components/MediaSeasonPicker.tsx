/**
 * MediaSeasonPicker — the seasons of a series: a strip of posters on a phone, a row of pills on a
 * computer, each with how much of it was watched. A season the library holds nothing of has no
 * count. One season is no choice, and draws nothing.
 */
import React, { useRef } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewHandle } from 'react-native'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { announcedShort, type SeasonChoice } from '../media-absent.js'
import { seasonCardPoster, seasonLabelKey } from '../media-series.js'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from '../media-tokens.js'
import { useMediaLanguage, useMediaUrls } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPoster } from './MediaPoster.js'

const CARD = { width: 100, height: 150 } as const
const FRAME = 2
/** How much of the accent lies behind the chosen pill. */
const TINT = 0.16

export interface MediaSeasonPickerProps {
  readonly seasons: readonly SeasonChoice[]
  readonly selected: number | null
  readonly computer: boolean
  /** The pills on one line that moves sideways and opens on the chosen one: where height is short (a sheet). */
  readonly strip?: boolean
  readonly seriesPoster: string | null
  readonly onChoose: (seasonNumber: number) => void
}

export function MediaSeasonPicker({
  seasons,
  selected,
  computer,
  strip = false,
  seriesPoster,
  onChoose,
}: MediaSeasonPickerProps): React.JSX.Element | null {
  const line = useRef<ScrollViewHandle | null>(null)
  const landed = useRef(false)
  const t = useMediaT()
  const { colors } = useKitTheme()
  const urls = useMediaUrls()
  const language = useMediaLanguage()
  if (seasons.length < 2) return null
  const choices = seasons.map((season) => {
    const on = season.seasonNumber === selected
    const name = t(seasonLabelKey(season.seasonNumber), { number: season.seasonNumber })
    const { announced } = season
    const count =
      announced !== null
        ? computer
          ? t('media.announced.badge')
          : (announcedShort(announced.date, Date.now(), language) ?? t('media.announced.noDate'))
        : season.count === null
          ? null
          : t('media.series.seasonProgress', {
              watched: season.count.watched,
              total: season.count.total,
            })
    const press = {
      accessibilityRole: 'button',
      accessibilityState: { selected: on },
      testID: `media-season-${season.seasonNumber}`,
      onPress: (): void => {
        haptics.tap()
        onChoose(season.seasonNumber)
      },
    } as const
    if (computer) {
      return (
        <Pressable
          key={season.seasonNumber}
          {...press}
          onLayout={(event) => {
            if (!strip || !on || landed.current) return
            landed.current = true
            line.current?.scrollTo({ x: event.nativeEvent.layout.x, animated: false })
          }}
          style={[
            styles.pill,
            announced === null ? null : styles.dashed,
            on
              ? { borderColor: colors.primary, backgroundColor: withAlpha(colors.primary, TINT) }
              : { borderColor: colors.border },
          ]}
        >
          <Text
            style={[styles.pillText, { color: on ? colors.foreground : colors.foregroundMuted }]}
          >
            {count === null ? name : `${name} · ${count}`}
          </Text>
        </Pressable>
      )
    }
    return (
      <Pressable key={season.seasonNumber} {...press} style={styles.card}>
        <View style={[styles.frame, { borderColor: on ? colors.primary : colors.background }]}>
          {announced === null ? (
            <MediaPoster
              uri={urls.resolve(seasonCardPoster(season, seriesPoster))}
              headersFor={urls.headersFor}
              width={CARD.width}
              height={CARD.height}
            />
          ) : (
            <View
              style={[
                styles.announced,
                styles.dashed,
                { borderColor: colors.border, backgroundColor: colors.surface },
              ]}
            >
              <Text style={[styles.badge, { color: colors.primary }]}>
                {t('media.announced.badge')}
              </Text>
            </View>
          )}
        </View>
        <Text
          style={[styles.name, { color: on ? colors.primary : colors.foreground }]}
          numberOfLines={1}
        >
          {name}
        </Text>
        {count !== null ? (
          <Text style={[styles.count, { color: colors.foregroundMuted }]}>{count}</Text>
        ) : null}
      </Pressable>
    )
  })
  if (computer && !strip) return <View style={styles.pills}>{choices}</View>
  if (computer)
    return (
      // scroll-inset-ok: a horizontal strip, not a screen scroller
      <ScrollView
        ref={line}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.line}
      >
        {choices}
      </ScrollView>
    )
  return (
    // scroll-inset-ok: a horizontal strip, not a screen scroller
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.cards}
    >
      {choices}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  line: { gap: SPACING.md },
  pill: {
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
  },
  pillText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  cards: { gap: SPACING.lg },
  card: { width: CARD.width + 2 * FRAME, gap: SPACING.xs },
  frame: { borderWidth: FRAME, borderRadius: RADIUS.xl },
  name: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  count: { fontSize: TYPOGRAPHY.size.xs },
  announced: {
    ...CARD,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: RADIUS.lg,
  },
  dashed: { borderStyle: 'dashed' },
  badge: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
})
