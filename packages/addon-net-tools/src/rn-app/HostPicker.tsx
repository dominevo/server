/**
 * HostPicker — today's hosts list (search, Add host) as the place a host is opened from: a full page while no
 * host is open, a sheet from the "+" of the host strip otherwise. Its gear opens the general settings (the
 * sign-ins every host can use).
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { HostsTab } from './HostsTab.js'
import { KeysTab } from './KeysTab.js'
import { ActionButton } from './NetUi.js'
import type { NetData } from './net-api.js'
import type {
  NetBrowsableHostRow,
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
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
}: {
  readonly data: HostPickerData
  readonly onPick: (host: NetHostRow) => void
}): React.JSX.Element {
  const t = useNetT()
  const [view, setView] = useState<'hosts' | 'keys'>('hosts')
  if (view === 'keys')
    return (
      <View style={styles.fill}>
        <View style={styles.back}>
          <ActionButton
            label={t('net.picker.back')}
            icon="chevron-left"
            onPress={() => setView('hosts')}
          />
        </View>
        <KeysTab hosts={data.hosts} identities={data.identities} />
      </View>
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
  if (mode === 'page') return <PickerBody data={data} onPick={onPick} />
  return (
    <SheetModal
      visible
      onClose={onClose}
      sheetStyle={[styles.sheet, { backgroundColor: colors.background }]}
      testID="net-host-picker"
    >
      <SheetHeader title={t('net.picker.title')} onClose={onClose} />
      <PickerBody data={data} onPick={onPick} />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  back: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md, alignItems: 'flex-start' },
  sheet: { height: '85%' },
})
