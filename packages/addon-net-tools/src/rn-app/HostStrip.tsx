/**
 * HostStrip — the open hosts as a scrollable row of tabs at the top of the app. A × closes a host (the app
 * asks first when a shell is attached), and the trailing "+" opens the host picker.
 */
import React, { useMemo } from 'react'
import { SegmentedTabs } from '@dominevo/viewer-kit'
import type { HostTab } from './net-session.js'
import type { NetHostRow } from './net-schemas.js'

export function HostStrip({
  tabs,
  hosts,
  active,
  onSelect,
  onClose,
  onAdd,
}: {
  readonly tabs: readonly HostTab[]
  readonly hosts: readonly NetHostRow[]
  readonly active: string
  readonly onSelect: (hostId: string) => void
  readonly onClose: (hostId: string) => void
  readonly onAdd: () => void
}): React.JSX.Element {
  const options = useMemo(
    () =>
      tabs.map((tab) => ({
        id: tab.hostId,
        label: hosts.find((h) => h.id === tab.hostId)?.label ?? tab.hostId,
      })),
    [tabs, hosts],
  )
  return (
    <SegmentedTabs
      options={options}
      value={active}
      onChange={onSelect}
      onClose={onClose}
      onAdd={onAdd}
      testID="net-host-strip"
    />
  )
}
