/**
 * TargetsTab — the person's own notifiers (their push devices), read from the notifier instances the hub
 * serves for them. Listing only: pairing a new device and editing one stay in the viewer for now.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type NcTargetInstance } from './nc-model.js'
import { type NcData } from './nc-api.js'
import { Block, BlockSkeleton, CardRow, Muted, Pill, Primary, ReadWarning } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function TargetsTab({
  notifiers,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  if (notifiers.error !== null) {
    return (
      <ReadWarning
        title={t('app.targets.loadFailed')}
        message={notifiers.error}
        onRetry={notifiers.reload}
      />
    )
  }
  if (notifiers.data === undefined) return <BlockSkeleton />
  return (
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
              </View>
              <Pill
                label={n.enabled === false ? t('app.off') : t('app.on')}
                tone={n.enabled === false ? 'neutral' : 'success'}
              />
            </CardRow>
          ))
        )}
      </Block>
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
