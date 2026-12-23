/**
 * FilePanes — the Files section of a wide window. The first pane is the open machine; where the window has
 * room a second pane shows a folder of ANOTHER machine, so a row is copied or moved across in one step (the
 * hub runs the transfer). The transfers of the person stay docked under the panes.
 */
import React, { useCallback, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { FilesTab } from './FilesTab.js'
import { ActionButton, CHIP_HEIGHT, Chip } from './NetUi.js'
import { TransfersList } from './TransfersList.js'
import type { NetData } from './net-api.js'
import { resolveSecondPane, secondPaneChoices, type PaneChoice } from './net-layout.js'
import { pinOf } from './net-model.js'
import type { NetBrowsableHostRow, NetHostRow, NetKnownHostRow } from './net-schemas.js'
import { terminalRetryToken } from './net-setup.js'
import { SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface FilePanesProps {
  readonly host: NetHostRow
  /** The share the first pane shows; `null` = the machine has none yet. */
  readonly shareId: string | null
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly NetKnownHostRow[]
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  /** Two panes side by side; else one. */
  readonly dual: boolean
  readonly onSelectShare: (shareId: string) => void
  readonly onFixSignIn: (hostId: string) => void
  readonly onAddShare: (hostId: string) => void
  readonly onChanged: () => void
}

const DOCK_MAX_HEIGHT = 220

export function FilePanes({
  host,
  shareId,
  hosts,
  known,
  browsable,
  dual,
  onSelectShare,
  onFixSignIn,
  onAddShare,
  onChanged,
}: FilePanesProps): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const [choice, setChoice] = useState<PaneChoice | null>(null)
  const [firstDir, setFirstDir] = useState('')
  const [secondDir, setSecondDir] = useState('')
  const [revision, setRevision] = useState(0)
  const started = useCallback((): void => setRevision((n) => n + 1), [])
  const noScreen = useCallback((): void => undefined, [])

  const others = secondPaneChoices(hosts, host.id)
  const second = dual ? resolveSecondPane(choice, hosts, host.id) : null
  const secondHost = hosts.find((h) => h.id === second?.hostId)
  const tokenOf = (h: NetHostRow): string =>
    terminalRetryToken({
      fingerprint: pinOf(h, known)?.hostKey.sha256 ?? null,
      identityId: h.identityId,
      signInRevision: 0,
    })

  return (
    <View style={styles.fill}>
      <View style={styles.panes}>
        <View style={styles.pane} testID="net-pane-first">
          {dual ? (
            <Text style={[styles.caption, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {host.label}
            </Text>
          ) : null}
          {host.shares.length > 1 ? (
            <View style={styles.chips} testID="net-share-bar">
              {host.shares.map((share) => (
                <Chip
                  key={share.id}
                  label={share.label ?? share.name}
                  selected={share.id === shareId}
                  onPress={() => onSelectShare(share.id)}
                />
              ))}
            </View>
          ) : null}
          {shareId === null ? (
            <View style={styles.pad}>
              <ActionButton
                label={t('net.action.addShare')}
                tone="primary"
                onPress={() => onAddShare(host.id)}
              />
            </View>
          ) : (
            <FilesTab
              key={`${host.id}/${shareId}`}
              hostId={host.id}
              shareId={shareId}
              browsable={browsable}
              hosts={hosts}
              onHostKeyChanged={onChanged}
              onFixSignIn={() => onFixSignIn(host.id)}
              onAddShare={() => onAddShare(host.id)}
              retryToken={tokenOf(host)}
              onScreen={noScreen}
              onDir={setFirstDir}
              onTransferStarted={started}
              otherPane={
                second === null || secondHost === undefined
                  ? null
                  : { ...second, dir: secondDir, hostLabel: secondHost.label }
              }
            />
          )}
        </View>
        {dual ? (
          <View
            style={[styles.pane, styles.second, { borderColor: colors.border }]}
            testID="net-pane-second"
          >
            {second === null || secondHost === undefined ? (
              <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
                {t('net.panes.noOther')}
              </Text>
            ) : (
              <>
                <View style={styles.chips} testID="net-pane-machines">
                  {others.map((other) => (
                    <Chip
                      key={other.id}
                      label={other.label}
                      selected={other.id === second.hostId}
                      onPress={() => setChoice({ hostId: other.id, shareId: '' })}
                    />
                  ))}
                </View>
                {secondHost.shares.length > 1 ? (
                  <View style={styles.chips}>
                    {secondHost.shares.map((share) => (
                      <Chip
                        key={share.id}
                        label={share.label ?? share.name}
                        selected={share.id === second.shareId}
                        onPress={() => setChoice({ hostId: secondHost.id, shareId: share.id })}
                      />
                    ))}
                  </View>
                ) : null}
                <FilesTab
                  key={`${second.hostId}/${second.shareId}`}
                  hostId={second.hostId}
                  shareId={second.shareId}
                  browsable={browsable}
                  hosts={hosts}
                  onHostKeyChanged={onChanged}
                  onFixSignIn={() => onFixSignIn(second.hostId)}
                  onAddShare={() => onAddShare(second.hostId)}
                  retryToken={tokenOf(secondHost)}
                  onScreen={noScreen}
                  onDir={setSecondDir}
                  onTransferStarted={started}
                  otherPane={
                    shareId === null
                      ? null
                      : { hostId: host.id, shareId, dir: firstDir, hostLabel: host.label }
                  }
                />
              </>
            )}
          </View>
        ) : null}
      </View>
      <View style={[styles.dock, { borderTopColor: colors.border }]} testID="net-transfers-dock">
        {/* scroll-inset-ok: a docked panel of a wide window, which has no bottom bar */}
        <ScrollView contentContainerStyle={styles.dockBody}>
          <TransfersList hosts={hosts} active revision={revision} />
        </ScrollView>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  panes: { flex: 1, flexDirection: 'row' },
  pane: { flex: 1, minWidth: 0 },
  second: { borderLeftWidth: StyleSheet.hairlineWidth },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
  },
  caption: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    // As tall as the chips heading the other pane, so the two lists start on one line.
    lineHeight: CHIP_HEIGHT,
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  pad: { padding: SPACING.xl, gap: SPACING.md },
  hint: { padding: SPACING.xl, fontSize: TYPOGRAPHY.size.md },
  dock: { maxHeight: DOCK_MAX_HEIGHT, borderTopWidth: StyleSheet.hairlineWidth },
  dockBody: { padding: SPACING.xl },
})
