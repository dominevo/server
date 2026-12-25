/**
 * ShareCard — the file being copied before the system panel opens: how much has come, and Cancel. When the browser
 * wants a new tap before it opens its panel, the card says that the file is ready and offers it.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ProgressStrip, useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton } from './NetUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { shareFraction, shareSizes, type FileShare } from './share-file.js'
import type { FileSharing } from './use-file-share.js'
import type { Translate } from './i18n/index.js'
import { useNetT } from './use-net-t.js'

const BAR_HEIGHT = 4

function lineOf(share: FileShare, t: Translate): string {
  if (share.ready) return t('net.share.readyHint')
  const { received, total } = shareSizes(share)
  return total === null
    ? t('net.share.progressUnknown', { received })
    : t('net.share.progress', { received, total })
}

export function ShareCard({
  sharing,
}: {
  readonly sharing: FileSharing
}): React.JSX.Element | null {
  const t = useNetT()
  const { colors } = useKitTheme()
  const [width, setWidth] = useState(0)
  const { share } = sharing
  if (share === null) return null
  const fraction = shareFraction(share)
  return (
    <View
      testID="net-share-card"
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <View style={styles.line}>
        <View style={styles.words}>
          <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
            {t(share.ready ? 'net.share.ready' : 'net.share.preparing', { name: share.name })}
          </Text>
          <Text style={[styles.sizes, { color: colors.foregroundMuted }]}>{lineOf(share, t)}</Text>
        </View>
        <ActionButton label={t('net.share.cancel')} onPress={sharing.cancel} />
        {share.ready ? (
          <ActionButton label={t('net.file.share')} tone="primary" onPress={sharing.sendReady} />
        ) : null}
      </View>
      {share.ready ? null : (
        <View style={styles.bar} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
          {width === 0 || ProgressStrip === undefined ? null : (
            <ProgressStrip
              progress={fraction === null ? { kind: 'unknown' } : { kind: 'known', fraction }}
              width={width}
              height={BAR_HEIGHT}
              color={colors.primary}
              trackColor={colors.border}
            />
          )}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: SPACING.xl,
    marginVertical: SPACING.md,
    padding: SPACING.lg,
    gap: SPACING.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.lg,
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  sizes: { fontSize: TYPOGRAPHY.size.sm },
  bar: { height: BAR_HEIGHT },
})
