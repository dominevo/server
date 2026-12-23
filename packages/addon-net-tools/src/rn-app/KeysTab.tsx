/**
 * KeysTab — the "Sign-ins" section: the accounts of the vault (a secret is never read back, only whether it is
 * stored), each with the hosts that use it. A sign-in in use cannot be removed. The fingerprints are not listed
 * here: a fingerprint is seen and forgotten on its host.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  DataList,
  DataListRow,
  Section,
  useConfirm,
  useNotice,
  type KitColumn,
  type KitGroupBy,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { IdentityEditor } from './IdentityEditor.js'
import { SectionRoot } from './NetUi.js'
import { useNetActions, type NetData } from './net-api.js'
import { errorText, identityLabel } from './net-model.js'
import { identityUsers } from './net-setup.js'
import type { NetHostRow, NetIdentityRow } from './net-schemas.js'
import { buildIdentityTable, LIST_GROUP_KEY, plainColumn } from './net-tables.js'
import { useNetT } from './use-net-t.js'

export function KeysTab({
  hosts,
  identities,
  onBack,
}: {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly identities: NetData<readonly NetIdentityRow[]>
  /** The sign-ins are a settings page of the machines list: Back returns to it. */
  readonly onBack?: () => void
}): React.JSX.Element {
  const t = useNetT()
  /** `undefined` = the list; `null` = a new sign-in; a row = that sign-in's editor. */
  const [editing, setEditing] = useState<NetIdentityRow | null | undefined>(undefined)
  const close = (): void => setEditing(undefined)

  if (editing !== undefined) {
    return (
      <IdentityEditor
        identity={editing}
        usedBy={
          editing === null ? [] : identityUsers(editing.id, hosts.data ?? []).map((h) => h.label)
        }
        onClose={close}
        onSaved={() => {
          identities.reload()
          close()
        }}
      />
    )
  }

  return (
    <SectionRoot
      title={t('net.sections.keys')}
      {...(onBack === undefined ? {} : { onBack })}
      actions={[
        { id: 'add', icon: 'plus', label: t('net.identity.new'), onPress: () => setEditing(null) },
      ]}
      scroll={false}
    >
      <View style={styles.fill}>
        <IdentityList identities={identities} hosts={hosts} onEdit={setEditing} />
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

  const usedByText = (identity: NetIdentityRow): string => {
    const users = identityUsers(identity.id, hosts.data ?? [])
    return users.length === 0
      ? t('net.identity.unused')
      : t('net.identity.usedBy', { hosts: users.map((h) => h.label).join(', ') })
  }

  const groupBy: KitGroupBy<NetIdentityRow> = {
    key: () => LIST_GROUP_KEY,
    label: () =>
      t('net.group.count', {
        name: t('net.sections.keys').toUpperCase(),
        count: table.rows.length,
      }),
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
      groupBy={groupBy}
      renderRow={(row: NetIdentityRow, fold) => (
        <Section>
          <DataListRow
            title={identityLabel(row)}
            subtitle={fold.detail}
            thumbnail={{ glyph: 'lock' }}
            badges={[{ label: usedByText(row), muted: true }]}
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
        </Section>
      )}
    />
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
