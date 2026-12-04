/** KpiRow — nodes, online, routers and median LQI, two by two on a phone. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { lqiTone, type LqiTone, type MeshStats } from './mesh-model.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

interface KpiProps {
  readonly label: string
  readonly value: string
  readonly color: string
}

function Kpi({ label, value, color }: KpiProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
    >
      <Text style={[styles.label, { color: colors.foregroundMuted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.value, { color }]}>{value}</Text>
    </View>
  )
}

export function useLqiColor(): (tone: LqiTone) => string {
  const { colors } = useKitTheme()
  return (tone) =>
    tone === 'good'
      ? colors.success
      : tone === 'fair'
        ? colors.warning
        : tone === 'poor'
          ? colors.danger
          : colors.foregroundSubtle
}

export function KpiRow({ stats }: { readonly stats: MeshStats }): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const lqiColor = useLqiColor()
  return (
    <View style={styles.grid}>
      <Kpi label={t('z2m.kpi.nodes')} value={String(stats.nodes)} color={colors.foreground} />
      <Kpi
        label={t('z2m.kpi.online')}
        value={String(stats.online)}
        color={stats.online === stats.nodes ? colors.success : colors.warning}
      />
      <Kpi label={t('z2m.kpi.routers')} value={String(stats.routers)} color={colors.foreground} />
      <Kpi
        label={t('z2m.kpi.medianLqi')}
        value={stats.medianLqi === null ? t('z2m.unknown') : String(stats.medianLqi)}
        color={lqiColor(lqiTone(stats.medianLqi))}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  card: {
    flexGrow: 1,
    flexBasis: '45%',
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: SPACING.xs,
  },
  label: { fontSize: TYPOGRAPHY.size.sm },
  value: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
})
