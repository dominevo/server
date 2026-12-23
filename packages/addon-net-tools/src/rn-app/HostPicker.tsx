/**
 * HostPicker — today's hosts list (search, Add host) as the place a host is opened from: a full page while no
 * host is open, a sheet from the "+" of the host strip otherwise. Its gear opens the general settings (the
 * sign-ins every host can use).
 */
import React, { useEffect, useState } from 'react'
import { StyleSheet } from 'react-native'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { HostsTab } from './HostsTab.js'
import { KeysTab } from './KeysTab.js'
import type { NetData } from './net-api.js'
import type {
  NetBrowsableHostRow,
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export interface HostPickerData {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly known: NetData<readonly NetKnownHostRow[]>
  readonly identities: NetData<readonly NetIdentityRow[]>
  readonly directory: NetData<NetNodeDirectory>
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  readonly reloadAll: () => void
}

function PickerBody({
  data,
  onPick,
  onScreen,
}: {
  readonly data: HostPickerData
  readonly onPick: (host: NetHostRow) => void
  /** A screen that carries its own title is on view, in place of the list. */
  readonly onScreen?: (open: boolean) => void
}): React.JSX.Element {
  const [view, setView] = useState<'hosts' | 'keys'>('hosts')
  useEffect(() => {
    if (view === 'keys') onScreen?.(true)
  }, [view, onScreen])
  if (view === 'keys')
    return (
      <KeysTab hosts={data.hosts} identities={data.identities} onBack={() => setView('hosts')} />
    )
  return (
    <HostsTab
      hosts={data.hosts}
      known={data.known}
      identities={data.identities}
      directory={data.directory}
      browsable={data.browsable}
      reloadAll={data.reloadAll}
      onPick={onPick}
      onSettings={() => setView('keys')}
      {...(onScreen === undefined ? {} : { onScreen })}
    />
  )
}

export function HostPicker({
  data,
  mode,
  onPick,
  onClose,
}: {
  readonly data: HostPickerData
  readonly mode: 'page' | 'sheet'
  readonly onPick: (host: NetHostRow) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  /** A screen with its own title is open inside the sheet: one title, not two stacked. */
  const [screen, setScreen] = useState(false)
  if (mode === 'page') return <PickerBody data={data} onPick={onPick} />
  return (
    <SheetModal
      visible
      onClose={onClose}
      sheetStyle={[styles.sheet, { backgroundColor: colors.background }]}
      testID="net-host-picker"
    >
      {screen ? null : <SheetHeader title={t('net.picker.title')} onClose={onClose} />}
      <PickerBody data={data} onPick={onPick} onScreen={setScreen} />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: { height: '85%' },
})
