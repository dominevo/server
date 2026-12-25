/**
 * HostChrome — the top of every phone section (the open machines and the name of the one in use), the same above a
 * section's content, and the probe of the room the phone's bottom bar takes.
 */
import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { ScreenToolbar, useKitBottomInset } from '@dominevo/viewer-kit'
import { resolveBarInset } from './bottom-inset.js'
import { HostStrip } from './HostStrip.js'
import type { NetHostRow } from './net-schemas.js'
import type { NetSession } from './net-session.js'
import { useNetT } from './use-net-t.js'

/** Reads the room the phone's bottom bar takes, from inside the section switch, for the layer outside it. */
export function InsetProbe({ onInset }: { readonly onInset: (inset: number) => void }): null {
  const inset = resolveBarInset(useKitBottomInset)
  useEffect(() => {
    onInset(inset)
  }, [inset, onInset])
  return null
}

export interface ChromeProps {
  readonly session: NetSession
  readonly hosts: readonly NetHostRow[]
  readonly host: NetHostRow | undefined
  readonly onSelect: (hostId: string) => void
  readonly onClose: (hostId: string) => void
  readonly onAdd: () => void
  readonly onSettings: () => void
}

/** The strip of open hosts and the toolbar (host name, its settings gear): the top of every phone section. */
export function HostChrome({
  session,
  hosts,
  host,
  onSelect,
  onClose,
  onAdd,
  onSettings,
}: ChromeProps): React.JSX.Element {
  const t = useNetT()
  return (
    <View>
      <HostStrip
        tabs={session.tabs}
        hosts={hosts}
        active={session.active ?? ''}
        onSelect={onSelect}
        onClose={onClose}
        onAdd={onAdd}
      />
      <ScreenToolbar
        title={host?.label ?? ''}
        {...(host === undefined ? {} : { subtitle: host.address })}
        actions={[
          {
            id: 'host-settings',
            icon: 'settings',
            label: t('net.hostSettings'),
            onPress: onSettings,
          },
        ]}
      />
    </View>
  )
}

/** The chrome above a section's content. */
export function HostFrame({
  grow = true,
  children,
  ...chrome
}: ChromeProps & {
  /** Fill the room below (a section's content), or take only the chrome's own height (the terminal layer). */
  readonly grow?: boolean
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <View style={grow ? styles.fill : undefined}>
      <HostChrome {...chrome} />
      {children}
    </View>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
