/**
 * MediaElsewhereSection — the "Not in your library" part of the search: titles found online, each with
 * the subscribed streaming services that offer it and an "Open in <service>" link out. It is its own
 * query: while it loads, when it fails, or when nothing is found it draws nothing, so the library hits
 * above it are never hidden or delayed by it.
 */
import React from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { isWebLink, type StreamingTitle } from './media-model.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaElsewhere } from './use-media.js'
import { useMediaT } from './use-media-t.js'

const POSTER_WIDTH = 56
const POSTER_HEIGHT = 84
const LOGO_SIZE = 20

export function MediaElsewhereSection({
  query,
}: {
  readonly query: string
}): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const found = useMediaElsewhere(query)
  const titles = found.data ?? []
  if (titles.length === 0) return null
  return (
    <View style={styles.section}>
      <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
        {t('media.search.elsewhere.title')}
      </Text>
      {titles.map((title) => (
        <ElsewhereRow key={`${title.kind}-${title.tmdbId}`} title={title} />
      ))}
    </View>
  )
}

function ElsewhereRow({ title }: { readonly title: StreamingTitle }): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const link = title.watchLink
  return (
    <View style={styles.row}>
      <View style={[styles.poster, { backgroundColor: colors.surface, borderRadius: RADIUS.md }]}>
        {title.posterUrl === null ? null : (
          <Image
            source={{ uri: title.posterUrl }}
            style={{ width: POSTER_WIDTH, height: POSTER_HEIGHT }}
          />
        )}
      </View>
      <View style={styles.body}>
        <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={2}>
          {title.title}
        </Text>
        {title.year === null ? null : (
          <Text style={[styles.sub, { color: colors.foregroundMuted }]}>{title.year}</Text>
        )}
        {title.providers.length === 0 || !isWebLink(link) ? (
          <Text style={[styles.sub, { color: colors.foregroundSubtle }]}>
            {t('media.search.elsewhere.none')}
          </Text>
        ) : (
          title.providers.map((provider) => (
            <Pressable
              key={provider.id}
              accessibilityRole="button"
              accessibilityLabel={t('media.search.elsewhere.open', {
                service: provider.name,
              })}
              style={[
                styles.action,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
              onPress={() => {
                haptics.tap()
                void Linking.openURL(link)
              }}
            >
              {provider.logoUrl === null ? null : (
                <Image source={{ uri: provider.logoUrl }} style={styles.logo} />
              )}
              <Text style={[styles.actionText, { color: colors.foreground }]} numberOfLines={1}>
                {t('media.search.elsewhere.open', { service: provider.name })}
              </Text>
            </Pressable>
          ))
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING['2xl'],
    gap: SPACING.lg,
  },
  heading: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  row: { flexDirection: 'row', gap: SPACING.lg },
  poster: { width: POSTER_WIDTH, height: POSTER_HEIGHT, overflow: 'hidden' },
  body: { flex: 1, gap: SPACING.sm },
  name: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  actionText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE, borderRadius: RADIUS.sm },
})
