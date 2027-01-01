/**
 * MediaSubtitleLookScreen — how the person's subtitles look: the picture to try it on stays at the
 * top, and under it the ready looks and what can be changed in one. Each change applies at once (a
 * personal preference, kept on the hub).
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  KitScreenScroll,
  Section,
  SelectRow,
  useKitTheme,
  type SelectOption,
} from '@dominevo/viewer-kit'
import { MediaSlider } from './components/MediaSlider.js'
import { MediaSubtitlePresets } from './components/MediaSubtitlePresets.js'
import { MediaSubtitleScene } from './components/MediaSubtitleScene.js'
import {
  SUBTITLE_BACKGROUND_RANGE,
  SUBTITLE_COLOUR_IDS,
  SUBTITLE_COLOURS,
  SUBTITLE_HEIGHT_RANGE,
  SUBTITLE_OUTLINE_IDS,
  SUBTITLE_SIZE_RANGE,
  type SubtitleColour,
  type SubtitleOutline,
} from './media-subtitle-look.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useSubtitleLook } from './use-subtitle-look.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const PAGE_MAX_WIDTH = 760
const PREVIEW_HEIGHT = 200
const PREVIEW_FONT = 19
const DOT = 25
const DOT_HIT = 36

const OUTLINE_LABEL: Readonly<Record<SubtitleOutline, string>> = {
  none: 'media.subtitles.outlineNone',
  soft: 'media.subtitles.outlineSoft',
  normal: 'media.subtitles.outlineNormal',
  strong: 'media.subtitles.outlineStrong',
}
const COLOUR_LABEL: Readonly<Record<SubtitleColour, string>> = {
  white: 'media.subtitles.colourWhite',
  yellow: 'media.subtitles.colourYellow',
  cyan: 'media.subtitles.colourCyan',
  green: 'media.subtitles.colourGreen',
  grey: 'media.subtitles.colourGrey',
}

export function MediaSubtitleLookScreen(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const handle = useSubtitleLook()
  const { look, preview, change } = handle
  useMediaHeader({ form: 'inner', title: t('media.subtitles.lookTitle') })
  const percent = (value: number): string => t('media.subtitles.percent', { value })
  const outlines: readonly SelectOption<SubtitleOutline>[] = SUBTITLE_OUTLINE_IDS.map((value) => ({
    value,
    label: t(OUTLINE_LABEL[value]),
  }))
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.preview}>
        <MediaSubtitleScene
          testID="media-subtitle-preview"
          look={look}
          lines={[t('media.subtitles.sample1'), t('media.subtitles.sample2')]}
          height={PREVIEW_HEIGHT}
          fontSize={PREVIEW_FONT}
        />
      </View>
      <KitScreenScroll contentContainerStyle={styles.content}>
        <Section title={t('media.subtitles.ready')}>
          <MediaSubtitlePresets selected={look.preset} onPick={handle.pick} />
        </Section>
        <Section title={t('media.subtitles.text')}>
          <MediaSlider
            testID="media-subtitle-size"
            label={t('media.subtitles.size')}
            value={look.size}
            {...SUBTITLE_SIZE_RANGE}
            format={percent}
            onPreview={(size) => preview(size === null ? null : { size })}
            onCommit={(size) => change({ size })}
          />
          <View style={[styles.colours, { borderBottomColor: colors.borderSubtle }]}>
            <Text style={[styles.label, { color: colors.foreground }]}>
              {t('media.subtitles.colour')}
            </Text>
            {SUBTITLE_COLOUR_IDS.map((colour) => (
              <Pressable
                key={colour}
                accessibilityRole="button"
                accessibilityLabel={t(COLOUR_LABEL[colour])}
                accessibilityState={{ selected: look.colour === colour }}
                testID={`media-subtitle-colour-${colour}`}
                onPress={() => change({ colour })}
                style={[
                  styles.dotRing,
                  { borderColor: look.colour === colour ? colors.primary : 'transparent' },
                ]}
              >
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: SUBTITLE_COLOURS[colour], borderColor: colors.border },
                  ]}
                />
              </Pressable>
            ))}
          </View>
          <MediaSlider
            testID="media-subtitle-height"
            label={t('media.subtitles.height')}
            value={look.height}
            {...SUBTITLE_HEIGHT_RANGE}
            format={percent}
            onPreview={(height) => preview(height === null ? null : { height })}
            onCommit={(height) => change({ height })}
            last
          />
        </Section>
        <Section title={t('media.subtitles.contrast')}>
          <SelectRow
            label={t('media.subtitles.outline')}
            options={outlines}
            value={look.outline}
            onChange={(outline) => change({ outline })}
          />
          <MediaSlider
            testID="media-subtitle-background"
            label={t('media.subtitles.background')}
            value={look.background}
            {...SUBTITLE_BACKGROUND_RANGE}
            format={(value) => (value === 0 ? t('media.subtitles.backgroundNone') : percent(value))}
            onPreview={(background) => preview(background === null ? null : { background })}
            onCommit={(background) => change({ background })}
            last
          />
        </Section>
        {handle.customised ? (
          <Section>
            <Pressable
              accessibilityRole="button"
              testID="media-subtitle-reset"
              onPress={handle.reset}
              style={styles.reset}
            >
              <Text style={[styles.resetText, { color: colors.primary }]}>
                {t('media.subtitles.reset')}
              </Text>
            </Pressable>
          </Section>
        ) : null}
        <Text style={[styles.note, { color: colors.foregroundMuted }]}>
          {t(
            handle.source === 'hub'
              ? 'media.subtitles.everywhere'
              : handle.source === 'device'
                ? 'media.settings.onDeviceOnly'
                : handle.source === 'failed'
                  ? 'media.settings.loadFailed'
                  : 'media.settings.pending',
          )}
        </Text>
      </KitScreenScroll>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  preview: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
    maxWidth: PAGE_MAX_WIDTH,
  },
  content: {
    padding: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    gap: SPACING.xl,
    maxWidth: PAGE_MAX_WIDTH,
  },
  colours: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  label: { flex: 1, fontSize: TYPOGRAPHY.size.md },
  resetText: { fontSize: TYPOGRAPHY.size.md },
  dotRing: {
    width: DOT_HIT,
    height: DOT_HIT,
    borderRadius: RADIUS.pill,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: DOT, height: DOT, borderRadius: RADIUS.pill, borderWidth: 1 },
  reset: { minHeight: 44, justifyContent: 'center', paddingHorizontal: SPACING.lg },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
})
