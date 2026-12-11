/**
 * RoomSheets — the two forms a room has: its name (create and rename) and the channels it holds. Both are
 * sheets; the write behind each one asks the operator first (`useRoomActions`).
 */
import React, { useMemo, useState } from 'react'
import type { CcuRoom, LinkEndpoint } from '../ccu/ccu-schemas.js'
import { endpointLabel } from '../ui/link-labels.js'
import { toggleIn } from './ccu-model.js'
import { ActionButton, Block, CardRow, Muted, SearchField } from './CcuUi.js'
import { CheckList, TextField } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

function matches(endpoint: LinkEndpoint, needle: string): boolean {
  if (needle === '') return true
  return [endpoint.address, endpoint.name ?? '', endpoint.deviceName ?? '']
    .join('\n')
    .toLowerCase()
    .includes(needle)
}

export function NameSheet({
  title,
  initial,
  onClose,
  onSave,
}: {
  readonly title: string
  readonly initial: string
  readonly onClose: () => void
  readonly onSave: (name: string) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const [name, setName] = useState(initial)
  const [saving, setSaving] = useState(false)
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave(name)
    } finally {
      setSaving(false)
    }
  }
  return (
    <SheetFrame title={title} onClose={onClose} testID="ccu-room-name-sheet">
      <Block title={t('rooms.fieldName')}>
        <CardRow first>
          <TextField value={name} onChangeText={setName} label={t('rooms.fieldName')} />
        </CardRow>
      </Block>
      <ActionButton
        label={t('rooms.save')}
        disabled={name.trim() === '' || name.trim() === initial || saving}
        onPress={() => void save()}
      />
    </SheetFrame>
  )
}

export function ChannelsSheet({
  room,
  channels,
  onClose,
  onSave,
}: {
  readonly room: CcuRoom
  readonly channels: readonly LinkEndpoint[]
  readonly onClose: () => void
  readonly onSave: (channels: readonly string[]) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const [members, setMembers] = useState<readonly string[]>(() =>
    room.channels.map((c) => c.address),
  )
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const needle = search.trim().toLowerCase()
  const visible = useMemo(
    () => channels.filter((endpoint) => matches(endpoint, needle)),
    [channels, needle],
  )
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave(members)
    } finally {
      setSaving(false)
    }
  }
  return (
    <SheetFrame
      title={t('rooms.channelsTitle', { name: room.name })}
      onClose={onClose}
      testID="ccu-room-channels-sheet"
    >
      <SearchField value={search} onChangeText={setSearch} placeholder={t('rooms.search')} />
      <Muted text={t('rooms.selected', { count: members.length })} />
      <Block title={t('rooms.colChannels')}>
        <CheckList
          items={visible.map((endpoint) => ({
            id: endpoint.address,
            label: endpointLabel(endpoint),
            detail:
              endpoint.deviceName === null
                ? endpoint.address
                : `${endpoint.deviceName} · ${endpoint.address}`,
          }))}
          selected={members}
          onToggle={(id) => setMembers((prev) => toggleIn(prev, id))}
        />
      </Block>
      <ActionButton label={t('rooms.save')} disabled={saving} onPress={() => void save()} />
    </SheetFrame>
  )
}
