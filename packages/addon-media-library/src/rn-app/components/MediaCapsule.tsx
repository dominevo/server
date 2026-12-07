/**
 * MediaCapsule — the floating section nav of the media app (Home · Series ·
 * Movies · Videos), the shape of the shell's bottom bar: a glass capsule over the page.
 * Pages add `MEDIA_CAPSULE_FOOTPRINT` to their bottom padding.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GlassSurface, Icon, useKitTheme } from '@dominevo/viewer-kit'
import { MEDIA_SECTIONS, type MediaSection } from '../media-routes.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

export const MEDIA_CAPSULE_TEST_ID = 'media-capsule'
const CAPSULE_HEIGHT = 64
const CAPSULE_MARGIN = SPACING.xl
/** How far page content must stay clear of the capsule, above the home indicator. */
export const MEDIA_CAPSULE_FOOTPRINT = CAPSULE_HEIGHT + CAPSULE_MARGIN * 2

const ICONS: Readonly<Record<MediaSection, string>> = {
  home: 'house',
  series: 'tv',
  movies: 'clapperboard',
  videos: 'video',
}

export interface MediaCapsuleProps {
  readonly active: MediaSection
  readonly onSelect: (section: MediaSection) => void
}

export function MediaCapsule({ active, onSelect }: MediaCapsuleProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useMediaT()
  const insets = useSafeAreaInsets()
  return (
    <GlassSurface
      variant="bar"
      testID={MEDIA_CAPSULE_TEST_ID}
      style={[
        styles.capsule,
        {
          left: CAPSULE_MARGIN,
          right: CAPSULE_MARGIN,
          bottom: CAPSULE_MARGIN + insets.bottom,
          height: CAPSULE_HEIGHT,
        },
      ]}
      contentStyle={styles.row}
    >
      {MEDIA_SECTIONS.map((section) => {
        const on = section.id === active
        const ink = on ? colors.primaryForeground : colors.foregroundMuted
        return (
          <Pressable
            key={section.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t(section.labelKey)}
            style={[styles.item, on ? { backgroundColor: colors.primary } : null]}
            onPress={() => {
              if (!on) onSelect(section.id)
            }}
          >
            <Icon name={ICONS[section.id]} size={20} color={ink} />
            <Text style={[styles.label, { color: ink }]}>{t(section.labelKey)}</Text>
          </Pressable>
        )
      })}
    </GlassSurface>
  )
}

const styles = StyleSheet.create({
  capsule: { position: 'absolute' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    height: CAPSULE_HEIGHT,
  },
  item: {
    flex: 1,
    height: 52,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
  },
  label: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
})
