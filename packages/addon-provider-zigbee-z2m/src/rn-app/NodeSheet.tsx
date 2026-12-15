/**
 * NodeSheet — one node: product, parent, link quality, firmware, power source, address, when it was
 * last seen and its links; and removing it from the network (optionally even if it does not answer,
 * optionally keeping it from joining again), confirmed first.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { MeshFeatures, MeshNode, MeshNodeDiagnostics, MeshTopology } from '@dominevo/types'
import {
  Icon,
  PickerSheet,
  ToggleRow,
  useConfirm,
  useKitLanguage,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import type { MeshApi } from './mesh-client.js'
import {
  linksOfNode,
  nodeState,
  parentLabelOf,
  productText,
  roleKey,
  whenText,
} from './mesh-model.js'
import { errorText } from './use-mesh.js'
import { DeviceDetail } from './DeviceDetail.js'
import { RenameForm } from './RenameForm.js'
import { ActionButton, Fact, NodeStateDot } from './Z2mUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface NodeSheetProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly node: MeshNode
  readonly topology: MeshTopology
  readonly features: MeshFeatures
  readonly onClose: () => void
  readonly onChanged: () => void
}

export function NodeSheet({
  api,
  networkId,
  node,
  topology,
  features,
  onClose,
  onChanged,
}: NodeSheetProps): React.JSX.Element {
  const t = useZ2mT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useNotice()
  const [report, setReport] = useState<MeshNodeDiagnostics | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [force, setForce] = useState(false)
  const [block, setBlock] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    setReport(undefined)
    setError(null)
    api.diagnostics(networkId, node.nodeKey).then(
      (answer) => {
        if (alive) setReport(answer)
      },
      (err: unknown) => {
        if (alive) setError(errorText(err))
      },
    )
    return () => {
      alive = false
    }
  }, [api, networkId, node.nodeKey, nonce])

  const retry = useCallback(() => setNonce((n) => n + 1), [])
  const unknown = t('z2m.unknown')
  const text = (v: string | number | null | undefined): string =>
    v === null || v === undefined || v === '' ? unknown : String(v)
  const online = report?.online !== undefined ? report.online : node.online
  const links = linksOfNode(topology, node.nodeKey)

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: t('z2m.remove.title', { label: node.label }),
      message: t('z2m.remove.message'),
      confirmLabel: t('z2m.remove.action'),
      destructive: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const result = await api.removeNode(networkId, node.nodeKey, {
        force: features.supportsForceRemove && force,
        block: features.supportsBlock && block,
      })
      if (!result.removed) {
        notice({
          title: t('z2m.remove.failedTitle'),
          message: result.error ?? t('z2m.remove.refused'),
        })
        return
      }
      onChanged()
      onClose()
    } catch (err) {
      notice({ title: t('z2m.remove.failedTitle'), message: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <PickerSheet
      title={node.label}
      subtitle={t(roleKey(node.role))}
      testID="z2m-node-sheet"
      onClose={onClose}
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t('z2m.close')}
          style={[styles.close, { backgroundColor: colors.surface }]}
        >
          <Icon name="x" size={18} color={colors.foreground} />
        </Pressable>
      }
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.state}>
          <NodeStateDot state={nodeState(online)} />
          <Text style={[styles.stateText, { color: colors.foregroundMuted }]}>
            {t(`z2m.state.${nodeState(online)}`)}
          </Text>
        </View>
        {error !== null ? (
          <Pressable onPress={retry} accessibilityRole="button">
            <Text style={[styles.error, { color: colors.danger }]}>
              {t('z2m.node.diagFailed')} {t('z2m.network.retry')}
            </Text>
          </Pressable>
        ) : null}
        {features.supportsRename === true ? (
          <View style={styles.rename}>
            <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
              {t('z2m.rename.title')}
            </Text>
            <RenameForm
              key={node.label}
              api={api}
              networkId={networkId}
              nodeKey={node.nodeKey}
              currentName={node.label}
              features={features}
              onRenamed={onChanged}
            />
          </View>
        ) : null}
        {node.deviceId === null ? null : <DeviceDetail deviceId={node.deviceId} />}
        <Fact label={t('z2m.node.product')} value={text(productText(report, node))} />
        <Fact label={t('z2m.node.parent')} value={text(parentLabelOf(topology, node))} />
        <Fact label={t('z2m.node.lqi')} value={text(report?.lqi ?? node.lqi)} />
        <Fact label={t('z2m.node.firmware')} value={text(report?.softwareVersion)} />
        <Fact label={t('z2m.node.power')} value={text(report?.powerSource)} />
        <Fact label={t('z2m.node.address')} value={text(report?.address)} />
        <Fact
          label={t('z2m.node.lastSeen')}
          value={text(whenText(report?.lastSeenAt ?? null, language))}
        />
        <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
          {t('z2m.node.links')}
        </Text>
        {links.length === 0 ? (
          <Text style={[styles.hint, { color: colors.foregroundSubtle }]}>
            {t('z2m.node.linksNone')}
          </Text>
        ) : (
          links.map(({ peerKey, link }) => (
            <Fact
              key={`${link.from}>${link.to}:${link.kind}`}
              label={topology.nodes.find((n) => n.nodeKey === peerKey)?.label ?? peerKey}
              value={link.lqi === null ? unknown : `${t('z2m.node.lqi')} ${link.lqi}`}
            />
          ))
        )}
        {features.supportsRemove ? (
          <View style={[styles.remove, { borderTopColor: colors.border }]}>
            {features.supportsForceRemove ? (
              <ToggleRow
                label={t('z2m.remove.force')}
                value={force}
                onValueChange={setForce}
                last
              />
            ) : null}
            {features.supportsBlock ? (
              <ToggleRow
                label={t('z2m.remove.block')}
                value={block}
                onValueChange={setBlock}
                last
              />
            ) : null}
            <ActionButton
              label={t('z2m.remove.action')}
              icon="trash"
              tone="danger"
              disabled={busy}
              onPress={() => void remove()}
            />
          </View>
        ) : null}
      </ScrollView>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  content: { padding: SPACING.xl, gap: SPACING.xs },
  close: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  state: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, paddingBottom: SPACING.md },
  stateText: { fontSize: TYPOGRAPHY.size.md },
  error: { fontSize: TYPOGRAPHY.size.sm, paddingBottom: SPACING.md },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingTop: SPACING.xl,
  },
  hint: { fontSize: TYPOGRAPHY.size.sm },
  rename: { gap: SPACING.md, paddingBottom: SPACING.xl },
  remove: {
    marginTop: SPACING.xl,
    paddingTop: SPACING.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
  },
})
