/**
 * KeysTab — the secrets side of the registry, admin only: the sign-ins (the vault; a secret is never read
 * back, only whether it is stored) and the SSH host keys the hub has confirmed. A sign-in in use cannot be
 * removed; forgetting a host key asks first and the host then needs its key confirmed again.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { DataList, DataListRow, useConfirm, useNotice, type KitColumn } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { HostKeyScreen } from './HostKeyScreen.js'
import { IdentityEditor } from './IdentityEditor.js'
import { Chip, SectionRoot } from './NetUi.js'
import { useNetActions, type NetData } from './net-api.js'
import { errorText, identityLabel, shortFingerprint } from './net-model.js'
import type { NetHostRow, NetIdentityRow, NetKnownHostRow } from './net-schemas.js'
import {
  buildIdentityTable,
  buildKnownHostRows,
  buildKnownHostTable,
  plainColumn,
  type KnownHostRow,
} from './net-tables.js'
import { SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

type Mode = 'identities' | 'keys'
type Pushed =
  | { readonly kind: 'identity'; readonly identity: NetIdentityRow | null }
  | { readonly kind: 'key'; readonly host: NetHostRow }

export function KeysTab({
  hosts,
  known,
  identities,
  reloadAll,
}: {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly known: NetData<readonly NetKnownHostRow[]>
  readonly identities: NetData<readonly NetIdentityRow[]>
  readonly reloadAll: () => void
}): React.JSX.Element {
  const t = useNetT()
  const [mode, setMode] = useState<Mode>('identities')
  const [pushed, setPushed] = useState<Pushed | null>(null)
  const close = (): void => setPushed(null)

  if (pushed !== null && pushed.kind === 'identity') {
    return (
      <IdentityEditor
        identity={pushed.identity}
        onClose={close}
        onSaved={() => {
          identities.reload()
          close()
        }}
      />
    )
  }
  if (pushed !== null && pushed.kind === 'key') {
    return <HostKeyScreen host={pushed.host} onClose={close} onChanged={reloadAll} />
  }

  const chips = (
    <View style={styles.chips}>
      <Chip
        label={t('net.keys.identities')}
        selected={mode === 'identities'}
        onPress={() => setMode('identities')}
      />
      <Chip
        label={t('net.keys.hostKeys')}
        selected={mode === 'keys'}
        onPress={() => setMode('keys')}
      />
    </View>
  )

  return (
    <SectionRoot
      title={t('net.sections.keys')}
      actions={
        mode === 'identities'
          ? [
              {
                id: 'add',
                icon: 'plus',
                label: t('net.identity.new'),
                onPress: () => setPushed({ kind: 'identity', identity: null }),
              },
            ]
          : []
      }
      scroll={false}
    >
      {chips}
      <View style={styles.fill}>
        {mode === 'identities' ? (
          <IdentityList
            identities={identities}
            hosts={hosts}
            onEdit={(identity) => setPushed({ kind: 'identity', identity })}
          />
        ) : (
          <KnownKeyList
            hosts={hosts}
            known={known}
            onRecheck={(host) => setPushed({ kind: 'key', host })}
            reloadAll={reloadAll}
          />
        )}
      </View>
    </SectionRoot>
  )
}

function IdentityList({
  identities,
  hosts,
  onEdit,
}: {
  readonly identities: NetData<readonly NetIdentityRow[]>
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly onEdit: (identity: NetIdentityRow) => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const rows = identities.data ?? []
  const definition = useMemo(
    () =>
      buildIdentityTable({
        label: t('net.identity.label'),
        username: t('net.identity.username'),
        method: t('net.identity.method'),
        methodName: (m) =>
          m === 'key' ? t('net.identity.methodKey') : t('net.identity.methodPassword'),
      }),
    [t],
  )
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )
  const columns: readonly KitColumn<NetIdentityRow>[] = definition.columns.map((c) =>
    plainColumn(definition, c.id, c.label, c.mobile, c.id === 'label' ? 'flex' : 150),
  )

  const remove = async (identity: NetIdentityRow): Promise<void> => {
    const ok = await confirm({
      title: t('net.identity.removeTitle', { label: identityLabel(identity) }),
      message: t('net.identity.removeMessage'),
      confirmLabel: t('net.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      const result = await actions.removeIdentity(identity.id)
      if (result.kind === 'in-use') {
        const names = result.hostIds
          .map((id) => hosts.data?.find((h) => h.id === id)?.label ?? id)
          .join(', ')
        notice({ title: t('net.identity.inUse'), message: names })
        return
      }
      identities.reload()
    } catch (err: unknown) {
      notice({ title: t('net.removeFailed'), message: errorText(err) })
    }
  }

  const loading = identities.data === undefined && identities.error === null
  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      columns={columns}
      keyExtractor={(row: NetIdentityRow) => row.id}
      searchPlaceholder={t('net.identity.search')}
      emptyText={t('net.identity.noMatch')}
      state={loading ? 'loading' : identities.error !== null ? 'error' : 'ready'}
      error={{ message: identities.error ?? '', onRetry: identities.reload }}
      empty={{ icon: 'lock', title: t('net.identity.none'), body: t('net.identity.vaultNote') }}
      onRowPress={onEdit}
      renderRow={(row: NetIdentityRow, fold) => (
        <DataListRow
          title={identityLabel(row)}
          subtitle={fold.detail}
          thumbnail={{ glyph: 'lock' }}
          onPress={() => onEdit(row)}
          menu={[
            { id: 'edit', label: t('net.edit'), icon: 'pencil', onPress: () => onEdit(row) },
            {
              id: 'remove',
              label: t('net.remove'),
              icon: 'trash',
              destructive: true,
              onPress: () => void remove(row),
            },
          ]}
        />
      )}
    />
  )
}

function KnownKeyList({
  hosts,
  known,
  onRecheck,
  reloadAll,
}: {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly known: NetData<readonly NetKnownHostRow[]>
  readonly onRecheck: (host: NetHostRow) => void
  readonly reloadAll: () => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const hostList = hosts.data ?? []
  const rows = useMemo(
    () =>
      buildKnownHostRows(known.data ?? [], (id) => hostList.find((h) => h.id === id)?.label ?? id),
    [known.data, hostList],
  )
  const definition = useMemo(
    () =>
      buildKnownHostTable({
        host: t('net.keys.host'),
        address: t('net.host.address'),
        key: t('net.detail.hostKey'),
      }),
    [t],
  )
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )
  const columns: readonly KitColumn<KnownHostRow>[] = definition.columns.map((c) =>
    plainColumn(definition, c.id, c.label, c.mobile, c.id === 'host' ? 'flex' : 200),
  )

  const forget = async (row: KnownHostRow): Promise<void> => {
    const ok = await confirm({
      title: t('net.key.forgetTitle', { host: row.hostLabel }),
      message: t('net.key.forgetMessage'),
      confirmLabel: t('net.key.forget'),
      destructive: true,
    })
    if (!ok) return
    try {
      await actions.forgetHostKey(row.known.hostId, row.known.port)
      reloadAll()
    } catch (err: unknown) {
      notice({ title: t('net.key.forgetFailed'), message: errorText(err) })
    }
  }

  const loading = known.data === undefined && known.error === null
  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      columns={columns}
      keyExtractor={(row: KnownHostRow) => row.key}
      searchPlaceholder={t('net.keys.search')}
      emptyText={t('net.keys.noMatch')}
      state={loading ? 'loading' : known.error !== null ? 'error' : 'ready'}
      error={{ message: known.error ?? '', onRetry: known.reload }}
      empty={{ icon: 'lock', title: t('net.keys.none'), body: t('net.keys.noneHint') }}
      renderRow={(row: KnownHostRow, fold) => {
        const host = hostList.find((h) => h.id === row.known.hostId)
        return (
          <DataListRow
            title={row.hostLabel}
            subtitle={`${row.known.hostKey.keyType} · ${shortFingerprint(row.known.hostKey.sha256)}`}
            thumbnail={{ glyph: 'lock' }}
            {...(host === undefined ? {} : { onPress: () => onRecheck(host) })}
            badges={[{ label: fold.detail, muted: true }]}
            menu={[
              ...(host === undefined
                ? []
                : [
                    {
                      id: 'recheck',
                      label: t('net.key.recheck'),
                      icon: 'refresh',
                      onPress: () => onRecheck(host),
                    },
                  ]),
              {
                id: 'forget',
                label: t('net.key.forget'),
                icon: 'trash',
                destructive: true,
                onPress: () => void forget(row),
              },
            ]}
          />
        )
      }}
    />
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  chips: {
    flexDirection: 'row',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
})
