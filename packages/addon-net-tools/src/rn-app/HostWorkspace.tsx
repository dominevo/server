/**
 * HostWorkspace — one opened host, a pushed screen with no tabs. From the top: the status (one "Ready" line, or
 * the four steps a host still needs, each with its action), "Connections" (the terminal and one row per share),
 * and the host's details with Edit and Remove. A connection opens as a full page with Back; the screens a fix
 * needs (fingerprint, sign-in, add share, remove) open over it, so the page and the terminal under it keep their
 * state. Each connection view keeps its own state and is keyed by host and connection (`connectionKey`).
 */
import React, { useCallback, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { ScreenToolbar, useAppSectionsHidden, useHostBack } from '@dominevo/viewer-kit'
import { FilesTab } from './FilesTab.js'
import { HostConnections, connectionKey, type ConnectionRef } from './HostConnections.js'
import { HostDetails } from './HostDetails.js'
import { HostKeyScreen } from './HostKeyScreen.js'
import { HostStatus } from './HostStatus.js'
import { IdentityEditor } from './IdentityEditor.js'
import { ShareSheet } from './ShareSheet.js'
import { ProtocolChip } from './ProtocolChip.js'
import { RemoveHostScreen } from './RemoveHostScreen.js'
import { TerminalTab } from './TerminalTab.js'
import type { ShellRef } from './net-session.js'
import type { NetData } from './net-api.js'
import { pinOf } from './net-model.js'
import { identityUsers, removableWithHost, terminalRetryToken } from './net-setup.js'
import type {
  NetBrowsableHostRow,
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
  NetShareRow,
} from './net-schemas.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'
import { BottomInsetSpacer } from './bottom-inset.js'

export interface HostWorkspaceProps {
  readonly host: NetHostRow
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly NetKnownHostRow[]
  readonly identities: readonly NetIdentityRow[]
  readonly directory: NetNodeDirectory | undefined
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  readonly onClose: () => void
  readonly onEdit: () => void
  /** The host, its shares, its fingerprint or its sign-in changed on the hub. */
  readonly onChanged: () => void
  /** The host is gone. */
  readonly onRemoved: () => void
  /**
   * The multi-host shell owns Terminal and Files: a connection row then hands over to it instead of opening a
   * page of its own, so this page is only the host's settings.
   */
  readonly onOpenConnection?: (ref: ConnectionRef) => void
  /** A screen to open straight away (a fix the Terminal or Files asked for). */
  readonly initialOverlay?: 'fingerprint' | 'signIn'
}

/** The single shell of the page-per-connection layout, which keeps nothing on the device. */
const LEGACY_SHELL: ShellRef = {
  id: 'legacy',
  sessionId: null,
  graceMs: null,
  lastSeenAt: null,
  end: null,
}
function ignore(): void {}

type Overlay =
  | { readonly kind: 'fingerprint' }
  | { readonly kind: 'signIn' }
  | { readonly kind: 'share'; readonly share: NetShareRow | null }
  | { readonly kind: 'remove' }

export function HostWorkspace(props: HostWorkspaceProps): React.JSX.Element {
  const { host, hosts, known, identities, onClose, onEdit, onChanged, onRemoved } = props
  const t = useNetT()
  const [connection, setConnection] = useState<ConnectionRef | null>(null)
  const [overlay, setOverlay] = useState<Overlay | null>(
    props.initialOverlay === undefined ? null : { kind: props.initialOverlay },
  )
  const endRequests = useRef<Set<string>>(new Set())
  const [signInRevision, setSignInRevision] = useState(0)
  const [filesScreen, setFilesScreen] = useState(false)
  const onScreen = useCallback((open: boolean): void => setFilesScreen(open), [])

  const pin = pinOf(host, known)
  const signIn = identities.find((i) => i.id === host.identityId)
  const retryToken = terminalRetryToken({
    fingerprint: pin?.hostKey.sha256 ?? null,
    identityId: host.identityId,
    signInRevision,
  })

  useAppSectionsHidden(true)
  useHostBack(() => {
    if (overlay !== null) setOverlay(null)
    else if (connection !== null && !filesScreen) setConnection(null)
    else if (connection === null) onClose()
    return true
  })

  const closeOverlay = (): void => setOverlay(null)
  const fixSignIn = (): void => {
    // A sign-in the host names but the list has not loaded yet is refetched, not replaced by the host form.
    if (signIn === undefined) {
      if (host.identityId === null) onEdit()
      else onChanged()
      return
    }
    setOverlay({ kind: 'signIn' })
  }
  const checkFingerprint = (): void => setOverlay({ kind: 'fingerprint' })
  const addShare = (): void => setOverlay({ kind: 'share', share: null })
  const editShare = (share: NetShareRow): void => setOverlay({ kind: 'share', share })

  if (overlay !== null && overlay.kind !== 'remove') {
    // The connection page stays mounted under a fix, hidden, so a terminal is not lost; only the overlay shows.
    const covered = renderConnection(false)
    return (
      <View style={styles.fill}>
        {covered}
        {overlay.kind === 'fingerprint' ? (
          <HostKeyScreen host={host} onClose={closeOverlay} onChanged={onChanged} />
        ) : overlay.kind === 'signIn' && signIn !== undefined ? (
          <IdentityEditor
            identity={signIn}
            usedBy={identityUsers(signIn.id, hosts).map((h) => h.label)}
            onClose={closeOverlay}
            onSaved={() => {
              setSignInRevision((n) => n + 1)
              onChanged()
              closeOverlay()
            }}
          />
        ) : overlay.kind === 'share' ? (
          <ShareSheet
            host={host}
            share={overlay.share}
            identities={identities}
            onClose={closeOverlay}
            onSaved={() => {
              onChanged()
              closeOverlay()
            }}
          />
        ) : null}
      </View>
    )
  }
  if (overlay !== null) {
    return (
      <RemoveHostScreen
        host={host}
        removableIdentity={removableWithHost(host, hosts, identities)}
        onClose={closeOverlay}
        onRemoved={onRemoved}
      />
    )
  }

  function renderConnection(shown: boolean): React.JSX.Element | null {
    if (connection === null) return null
    const key = connectionKey(host.id, connection)
    const style = shown ? styles.fill : styles.hidden
    const shareOpen =
      connection.kind === 'files' ? host.shares.find((s) => s.id === connection.shareId) : undefined
    return (
      <View key={key} style={style} testID="net-host-connection">
        {shown && !filesScreen ? (
          <ScreenToolbar
            title={
              connection.kind === 'terminal'
                ? t('net.hostbar.terminal')
                : (host.shares.find((s) => s.id === connection.shareId)?.label ??
                  host.shares.find((s) => s.id === connection.shareId)?.name ??
                  t('net.connections.title'))
            }
            subtitle={host.label}
            onBack={() => setConnection(null)}
          />
        ) : null}
        {shown && !filesScreen && connection.kind === 'files' && shareOpen !== undefined ? (
          <View style={styles.protocolBar}>
            <ProtocolChip kind={{ kind: 'share', protocol: shareOpen.protocol }} />
          </View>
        ) : null}
        {connection.kind === 'terminal' ? (
          host.terminal.ssh ? (
            <TerminalTab
              host={host}
              onCheckFingerprint={checkFingerprint}
              onFixSignIn={fixSignIn}
              retryToken={retryToken}
              shell={LEGACY_SHELL}
              onReport={ignore}
              onLimits={ignore}
              endRequests={endRequests}
              endsOnUnmount
            />
          ) : null
        ) : (
          <FilesTab
            hostId={host.id}
            shareId={connection.shareId}
            browsable={props.browsable}
            hosts={hosts}
            onHostKeyChanged={onChanged}
            onFixSignIn={fixSignIn}
            onAddShare={addShare}
            retryToken={retryToken}
            onScreen={onScreen}
          />
        )}
      </View>
    )
  }

  if (connection !== null) return <View style={styles.fill}>{renderConnection(true)}</View>

  return (
    <View style={styles.fill} testID="net-host-workspace">
      <ScreenToolbar title={host.label} subtitle={host.address} onBack={onClose} />
      <ScrollView contentContainerStyle={styles.page}>
        <HostStatus
          host={host}
          fingerprint={pin?.hostKey.sha256 ?? null}
          signInRevision={signInRevision}
          onCheckFingerprint={checkFingerprint}
          onFixSignIn={fixSignIn}
          onAddShare={addShare}
          onChanged={onChanged}
        />
        <HostConnections
          host={host}
          onOpen={props.onOpenConnection ?? setConnection}
          onAddShare={addShare}
          onEditShare={editShare}
          onChanged={onChanged}
        />
        <HostDetails
          host={host}
          pin={pin}
          signIn={signIn}
          directory={props.directory}
          onEditSignIn={fixSignIn}
          onCheckFingerprint={checkFingerprint}
          onEdit={onEdit}
          onRemove={() => setOverlay({ kind: 'remove' })}
        />
        <BottomInsetSpacer />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  protocolBar: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.lg,
    alignItems: 'flex-start',
  },
  page: { padding: SCREEN_GUTTER, gap: SPACING['2xl'] },
})
