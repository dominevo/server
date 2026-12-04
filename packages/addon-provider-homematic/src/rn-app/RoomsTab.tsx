/**
 * RoomsTab — the CCU's rooms: create, rename, delete, and which channels each holds. Every write
 * asks first.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  CcuRoomSchema,
  CcuRoomsResultSchema,
  OkResultSchema,
  RoomChannelsResultSchema,
  type CcuRoom,
  type LinkEndpoint,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { endpointLabel } from '../ui/link-labels.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { toggleIn } from './ccu-model.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Primary,
  ReadWarning,
  SearchField,
} from './CcuUi.js'
import { CheckList, TextField } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

function matches(endpoint: LinkEndpoint, needle: string): boolean {
  if (needle === '') return true
  return [endpoint.address, endpoint.name ?? '', endpoint.deviceName ?? '']
    .join('\n')
    .toLowerCase()
    .includes(needle)
}

function NameSheet({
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

function ChannelsSheet({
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

type Form =
  | { readonly kind: 'create' }
  | { readonly kind: 'rename'; readonly room: CcuRoom }
  | { readonly kind: 'channels'; readonly room: CcuRoom }

export function RoomsTab({
  trpc,
  integrationId,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
}): React.JSX.Element {
  const t = useCcuT()
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const rooms = useCcuData(trpc, 'listCcuRooms', input, CcuRoomsResultSchema)
  const write = useCcuWrite(trpc)
  const [form, setForm] = useState<Form | null>(null)

  const create = async (name: string): Promise<void> => {
    const done = await write({
      action: 'createCcuRoom',
      input: { integrationId, name },
      schema: CcuRoomSchema,
      title: t('rooms.createTitle'),
      message: t('rooms.createMessage', { name: name.trim() }),
      confirmLabel: t('rooms.createConfirm'),
    })
    if (done !== null) {
      setForm(null)
      rooms.reload()
    }
  }

  const rename = async (room: CcuRoom, name: string): Promise<void> => {
    const done = await write({
      action: 'renameCcuRoom',
      input: { integrationId, id: room.id, name },
      schema: OkResultSchema,
      title: t('rooms.renameTitle'),
      message: t('rooms.renameMessage', { from: room.name, to: name.trim() }),
      confirmLabel: t('rooms.renameConfirm'),
    })
    if (done !== null) {
      setForm(null)
      rooms.reload()
    }
  }

  const remove = async (room: CcuRoom): Promise<void> => {
    const done = await write({
      action: 'deleteCcuRoom',
      input: { integrationId, id: room.id },
      schema: OkResultSchema,
      title: t('rooms.deleteTitle'),
      message: t('rooms.deleteMessage', { name: room.name }),
      confirmLabel: t('rooms.deleteConfirm'),
      destructive: true,
    })
    if (done !== null) rooms.reload()
  }

  const saveChannels = async (room: CcuRoom, channels: readonly string[]): Promise<void> => {
    const done = await write({
      action: 'setCcuRoomChannels',
      input: { integrationId, id: room.id, channels },
      schema: RoomChannelsResultSchema,
      title: t('rooms.membersTitle'),
      message: t('rooms.membersMessage', { name: room.name, count: channels.length }),
      confirmLabel: t('rooms.membersConfirm'),
    })
    if (done !== null) {
      setForm(null)
      rooms.reload()
    }
  }

  if (rooms.error !== null) {
    return (
      <ReadWarning title={t('rooms.loadFailed')} message={rooms.error} onRetry={rooms.reload} />
    )
  }
  const data = rooms.data
  if (data === undefined) return <BlockSkeleton />
  return (
    <View style={styles.stack}>
      <Block
        title={t('rooms.title')}
        action={
          <ActionButton
            label={t('rooms.newRoom')}
            icon="plus"
            onPress={() => setForm({ kind: 'create' })}
          />
        }
      >
        {data.rooms.length === 0 ? (
          <CardRow first>
            <Muted text={t('rooms.none')} />
          </CardRow>
        ) : (
          data.rooms.map((room, index) => (
            <CardRow key={room.id} first={index === 0}>
              <Primary text={room.name} />
              <Muted
                text={
                  room.channels.length === 0 ? '—' : room.channels.map(endpointLabel).join(', ')
                }
              />
              <View style={styles.row}>
                <ActionButton
                  label={t('rooms.editChannels')}
                  tone="neutral"
                  onPress={() => setForm({ kind: 'channels', room })}
                />
                <ActionButton
                  label={t('rooms.rename')}
                  tone="neutral"
                  onPress={() => setForm({ kind: 'rename', room })}
                />
                <ActionButton
                  label={t('rooms.delete')}
                  tone="danger"
                  onPress={() => void remove(room)}
                />
              </View>
            </CardRow>
          ))
        )}
      </Block>
      {form?.kind === 'create' ? (
        <NameSheet
          title={t('rooms.newRoom')}
          initial=""
          onClose={() => setForm(null)}
          onSave={create}
        />
      ) : null}
      {form?.kind === 'rename' ? (
        <NameSheet
          title={t('rooms.renameTitle')}
          initial={form.room.name}
          onClose={() => setForm(null)}
          onSave={(name) => rename(form.room, name)}
        />
      ) : null}
      {form?.kind === 'channels' ? (
        <ChannelsSheet
          room={form.room}
          channels={data.channels}
          onClose={() => setForm(null)}
          onSave={(channels) => saveChannels(form.room, channels)}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
