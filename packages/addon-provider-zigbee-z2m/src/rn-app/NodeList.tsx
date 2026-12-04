/** NodeList — every node of the network, offline first: state, role, parent router and link quality. */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { MeshNode, MeshTopology } from '@dominevo/types'
import { Section, useKitTheme } from '@dominevo/viewer-kit'
import { lqiTone, nodeState, parentLabelOf, roleKey, sortNodes } from './mesh-model.js'
import { useLqiColor } from './KpiRow.js'
import { NodeStateDot } from './Z2mUi.js'
import { SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface NodeListProps {
  readonly topology: MeshTopology
  readonly onSelect: (nodeKey: string) => void
}

export function NodeList({ topology, onSelect }: NodeListProps): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const lqiColor = useLqiColor()
  const nodes = sortNodes(topology.nodes)
  return (
    <Section title={t('z2m.nodes.title')}>
      {nodes.length === 0 ? (
        <Text style={[styles.empty, { color: colors.foregroundMuted }]}>{t('z2m.nodes.none')}</Text>
      ) : (
        nodes.map((node: MeshNode) => {
          const parent = parentLabelOf(topology, node)
          const detail = [
            t(roleKey(node.role)),
            parent === null ? null : t('z2m.nodes.parent', { parent }),
          ]
            .filter((x): x is string => x !== null)
            .join(' · ')
          return (
            <Pressable
              key={node.nodeKey}
              onPress={() => onSelect(node.nodeKey)}
              accessibilityRole="button"
              accessibilityLabel={node.label}
              style={[styles.row, { borderBottomColor: colors.borderSubtle }]}
            >
              <NodeStateDot state={nodeState(node.online)} />
              <View style={styles.main}>
                <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                  {node.label}
                </Text>
                <Text style={[styles.detail, { color: colors.foregroundMuted }]} numberOfLines={1}>
                  {detail}
                </Text>
              </View>
              <Text style={[styles.lqi, { color: lqiColor(lqiTone(node.lqi)) }]}>
                {node.lqi === null ? t('z2m.unknown') : String(node.lqi)}
              </Text>
            </Pressable>
          )
        })
      )}
    </Section>
  )
}

const styles = StyleSheet.create({
  empty: { padding: SPACING.xl, fontSize: TYPOGRAPHY.size.md },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  main: { flex: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  detail: { fontSize: TYPOGRAPHY.size.sm },
  lqi: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.bold,
    minWidth: 32,
    textAlign: 'right',
  },
})
