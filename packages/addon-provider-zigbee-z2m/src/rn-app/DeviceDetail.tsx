/**
 * DeviceDetail — an adopted node's state, controls and recent events, drawn by the host kit
 * (`DeviceControls`, `DeviceEvents`; planning#949). An app build without them draws nothing, so the
 * sheet keeps today's content.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { DeviceControls, DeviceEvents, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export const HAS_DEVICE_KIT =
  typeof DeviceControls === 'function' && typeof DeviceEvents === 'function'

export function DeviceDetail({
  deviceId,
}: {
  readonly deviceId: number
}): React.JSX.Element | null {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  if (!HAS_DEVICE_KIT) return null
  return (
    <View style={styles.block}>
      <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
        {t('z2m.node.controls')}
      </Text>
      <DeviceControls deviceId={deviceId} />
      <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
        {t('z2m.node.events')}
      </Text>
      <DeviceEvents deviceId={deviceId} limit={10} />
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: SPACING.md, paddingTop: SPACING.xl },
  heading: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
})
