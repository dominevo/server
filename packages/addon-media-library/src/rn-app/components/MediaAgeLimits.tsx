/**
 * MediaAgeLimits — the administration's list of people with the highest age each may see and how many
 * titles that leaves them. A tap opens the sheet that sets it; nothing is written from this list.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, Section, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { MediaErrorState } from '../MediaErrorState.js'
import { personLine, personValue } from '../media-age.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useAgeLimits, useSaveAgeLimit } from '../use-age-limits.js'
import { useMediaT } from '../use-media-t.js'
import { MediaAgeLimitSheet } from './MediaAgeLimitSheet.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaValueRow } from './MediaValueRow.js'

const SKELETON_ROWS = [0, 1, 2] as const

export function MediaAgeLimits(): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const limits = useAgeLimits()
  const save = useSaveAgeLimit()
  const [editing, setEditing] = useState<string | null>(null)
  const { data } = limits
  // The hub answered that it has no age limits.
  if (data === null) return null

  const note = [styles.note, { color: colors.foregroundMuted }]
  const target = data?.people.find((person) => person.userId === editing)
  let body: React.ReactNode
  if (data === undefined)
    body = limits.isError ? (
      <MediaErrorState title={t('media.age.loadFailed')} onRetry={() => void limits.refetch()} />
    ) : (
      <View style={styles.pending} testID="media-age-pending">
        {SKELETON_ROWS.map((row) => (
          // The kit's box fills its parent.
          <View key={row} style={styles.skeleton}>
            <SkeletonBox />
          </View>
        ))}
      </View>
    )
  else if (data.people.length === 0) body = <EmptyState title={t('media.age.nobody')} />
  else
    body = data.people.map((person, index) => (
      <MediaValueRow
        key={person.userId}
        testID={`media-age-person-${person.userId}`}
        label={person.username}
        line={personLine(t, person)}
        value={personValue(t, person)}
        last={index === data.people.length - 1}
        onPress={() => setEditing(person.userId)}
      />
    ))

  return (
    <View style={styles.block}>
      <Section title={t('media.age.title')} testID="media-age-limits">
        {body}
      </Section>
      {data === undefined ? null : (
        <Text style={note}>
          {t(data.people.length === 1 ? 'media.age.onlyYou' : 'media.age.hint')}
        </Text>
      )}
      {data !== undefined && limits.isError ? (
        <View style={styles.stale} testID="media-age-stale">
          <Text style={note}>{t('media.age.stale')}</Text>
          <View style={styles.retry}>
            <MediaOutlineButton
              icon="rotate-cw"
              label={t('media.common.retry')}
              testID="media-age-stale-retry"
              onPress={() => void limits.refetch()}
            />
          </View>
        </View>
      ) : null}
      {target === undefined || data === undefined ? null : (
        <MediaAgeLimitSheet
          key={target.userId}
          person={target}
          unrated={data.unrated}
          onSave={(patch) => save(target.userId, patch)}
          onClose={() => setEditing(null)}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: SPACING.md },
  pending: { padding: SPACING.lg, gap: SPACING.md },
  skeleton: { height: 44 },
  stale: { gap: SPACING.md },
  retry: { flexDirection: 'row', paddingHorizontal: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
})
