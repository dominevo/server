/**
 * GroupPresets — "Start from a template" (planning#1600): the hub's ready looks, eight first and the rest on demand.
 * Without an answer the form is complete all the same; a failed read says so and can be asked again.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SkeletonBox, useCapClient, useKitTheme } from '@dominevo/viewer-kit'
import { GroupAvatar } from './GroupAvatar.js'
import {
  FIRST_PRESETS,
  PresetsAnswerSchema,
  orderedPresets,
  presetLook,
  presetName,
  type GroupPreset,
} from './group-presets.js'
import { useNcRead } from './nc-api.js'
import { ActionButton, Muted } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 46

export function GroupPresets({
  onPick,
}: {
  readonly onPick: (preset: GroupPreset) => void
}): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  const client = useCapClient()
  const [all, setAll] = useState(false)
  const read = useNcRead('group-presets', async () =>
    orderedPresets(
      PresetsAnswerSchema.parse(await client.query('notificationGroups', 'presets', {})).presets,
    ),
  )
  const presets = read.data
  if (presets?.length === 0) return null
  return (
    <View style={styles.root} testID="nc-group-presets">
      <Text style={[styles.title, { color: colors.foregroundMuted }]}>
        {t('app.groups.presets.title')}
      </Text>
      {presets === undefined && read.error !== null ? (
        <View style={styles.failed}>
          <Muted text={t('app.groups.presets.failed')} />
          <ActionButton label={t('app.retry')} icon="refresh-cw" onPress={read.reload} />
        </View>
      ) : (
        <View style={styles.grid}>
          {presets === undefined
            ? Array.from({ length: FIRST_PRESETS }, (_, at) => (
                <View key={at} style={styles.cell}>
                  <SkeletonBox style={styles.face} />
                </View>
              ))
            : (all ? presets : presets.slice(0, FIRST_PRESETS)).map((preset) => {
                const name = presetName(preset, t)
                return (
                  <Pressable
                    key={preset.id}
                    onPress={() => onPick(preset)}
                    accessibilityRole="button"
                    accessibilityLabel={name}
                    testID={`nc-preset-${preset.id}`}
                    style={styles.cell}
                  >
                    <GroupAvatar look={presetLook(preset)} name={name} size={FACE} />
                    <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                      {name}
                    </Text>
                  </Pressable>
                )
              })}
        </View>
      )}
      {presets === undefined || presets.length <= FIRST_PRESETS ? null : (
        <Pressable
          onPress={() => setAll((now) => !now)}
          accessibilityRole="button"
          hitSlop={8}
          testID="nc-presets-all"
          style={styles.more}
        >
          <Text style={[styles.moreText, { color: colors.primary }]}>
            {t(all ? 'app.groups.presets.fewer' : 'app.groups.presets.all')}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: SPACING.lg },
  title: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  failed: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: SPACING.xl },
  face: { width: FACE, height: FACE, borderRadius: FACE / 2 },
  cell: { width: '25%', alignItems: 'center', gap: SPACING.md, paddingHorizontal: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.sm },
  more: { alignSelf: 'center', paddingVertical: SPACING.sm },
  moreText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
