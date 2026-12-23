/**
 * TerminalLayer — every shell of every open machine, mounted at once and kept outside the section switch, so
 * a shell survives a change of section, of machine and of layout (phone bar or wide window). Only the active
 * shell of the active machine is on screen; a wide window can put a second one beside it.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton, ReadWarning } from './NetUi.js'
import { ShellBar } from './ShellBar.js'
import { TerminalTab, type ShellReport } from './TerminalTab.js'
import type { ShellLimits } from './net-limits.js'
import { pinOf } from './net-model.js'
import type { NetHostRow, NetKnownHostRow } from './net-schemas.js'
import type { NetSession } from './net-session.js'
import { terminalRetryToken } from './net-setup.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
import type { SessionLimits } from './terminal-wire.js'
import { useNetT } from './use-net-t.js'

/** Where the layer sits inside the app's root: clear of the phone's bottom bar, or of the wide window's chrome. */
export interface LayerRect {
  readonly top: number
  readonly left: number
  readonly bottom: number
}

export interface TerminalLayerProps {
  readonly shown: boolean
  readonly rect: LayerRect
  readonly session: NetSession
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly NetKnownHostRow[]
  /** Wraps the shell strip in whatever the layout puts above a section. */
  readonly chrome: (children: React.ReactNode) => React.JSX.Element
  readonly limits: ShellLimits
  readonly total: number
  /** The shell drawn beside the active one (wide windows); `null` = one shell. */
  readonly beside: string | null
  /** Offered only where two shells fit side by side. */
  readonly onBeside?: () => void
  readonly endRequests: React.MutableRefObject<Set<string>>
  readonly onAddShell: () => void
  readonly onSelectShell: (shellId: string) => void
  readonly onCloseShell: (shellId: string) => void
  readonly onReport: (hostId: string, shellId: string, report: ShellReport) => void
  readonly onLimits: (limits: SessionLimits | null) => void
  readonly onFix: (overlay: 'fingerprint' | 'signIn') => void
  readonly onSettings: () => void
  /** Under the shell strip: the shells this person has open on another device. */
  readonly footer?: React.ReactNode
}

export function TerminalLayer({
  shown,
  rect,
  session,
  hosts,
  known,
  chrome,
  limits,
  total,
  beside,
  onBeside,
  endRequests,
  onAddShell,
  onSelectShell,
  onCloseShell,
  onReport,
  onLimits,
  onFix,
  onSettings,
  footer,
}: TerminalLayerProps): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const tab = session.tabs.find((x) => x.hostId === session.active)
  const host = hosts.find((h) => h.id === tab?.hostId)
  const pair = beside !== null && tab !== undefined && tab.shells.some((s) => s.id === beside)
  return (
    <View
      style={[
        styles.layer,
        { top: rect.top, left: rect.left, bottom: rect.bottom, backgroundColor: colors.background },
        shown ? null : styles.hidden,
      ]}
      pointerEvents={shown ? 'box-none' : 'none'}
      testID="net-terminal-layer"
    >
      {shown && tab !== undefined
        ? chrome(
            host !== undefined && host.terminal.ssh ? (
              <>
                <ShellBar
                  tab={tab}
                  limits={limits}
                  total={total}
                  beside={pair ? beside : null}
                  onSelect={onSelectShell}
                  onAdd={onAddShell}
                  onClose={onCloseShell}
                  {...(onBeside === undefined ? {} : { onBeside })}
                />
                {footer}
              </>
            ) : (
              <View style={styles.pad}>
                <ReadWarning title={t('net.terminal.refusal.sshOff')} message="" />
                <ActionButton label={t('net.hostSettings')} onPress={onSettings} />
              </View>
            ),
          )
        : null}
      <View
        style={shown ? [styles.shells, pair ? styles.pair : null] : styles.hidden}
        pointerEvents="box-none"
      >
        {session.tabs.flatMap((one) => {
          const owner = hosts.find((h) => h.id === one.hostId)
          if (owner === undefined || !owner.terminal.ssh) return []
          const retryToken = terminalRetryToken({
            fingerprint: pinOf(owner, known)?.hostKey.sha256 ?? null,
            identityId: owner.identityId,
            signInRevision: 0,
          })
          const onScreen = shown && one.hostId === session.active
          return one.shells.map((shell) => {
            const active = one.activeShell === shell.id
            const visible = onScreen && (active || (pair && shell.id === beside))
            return (
              <View
                key={shell.id}
                style={
                  !visible
                    ? styles.hidden
                    : pair
                      ? [
                          styles.half,
                          { borderColor: active ? colors.primary : colors.border },
                        ]
                      : styles.fill
                }
              >
                <TerminalTab
                  host={owner}
                  shell={shell}
                  retryToken={retryToken}
                  endRequests={endRequests}
                  onCheckFingerprint={() => onFix('fingerprint')}
                  onFixSignIn={() => onFix('signIn')}
                  onReport={(r) => onReport(one.hostId, shell.id, r)}
                  onLimits={onLimits}
                />
              </View>
            )
          })
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  layer: { position: 'absolute', right: 0 },
  hidden: { display: 'none' },
  shells: { flex: 1 },
  pair: { flexDirection: 'row', gap: SPACING.sm, padding: SPACING.sm },
  half: { flex: 1, borderWidth: 1, overflow: 'hidden' },
  pad: { padding: SCREEN_GUTTER, gap: SPACING.md },
})
