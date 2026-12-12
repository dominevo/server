/**
 * HostsTab — the hosts of the registry as ONE table (the kit's `DataList` over a headless definition) with
 * search and System / Key filters, plus every screen a host leads to, pushed over the list: detail, add and
 * edit (one Save / Discard form), the host-key trust flow, a share-name prompt and the sign-in editor (so a
 * host form can create the sign-in it needs without losing its draft).
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { DataList, DataListRow, useConfirm, useNotice, type KitColumn } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { HostWorkspace } from './HostWorkspace.js'
import { HostForm } from './HostForm.js'
import { HostKeyScreen } from './HostKeyScreen.js'
import { IdentityEditor } from './IdentityEditor.js'
import { SectionRoot } from './NetUi.js'
import { PromptScreen } from './PromptScreen.js'
import { useNetActions, type NetData } from './net-api.js'
import {
  buildHostRows,
  draftOf,
  errorText,
  NEW_HOST_DRAFT,
  pinOf,
  type HostDraft,
  type HostRow,
} from './net-model.js'
import { popRoute, pushRoute, topRoute, type RouteStack } from './net-routes.js'
import type {
  NetBrowsableHostRow,
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import {
  buildHostTable,
  HOST_FILTER_KEY,
  HOST_FILTER_SYSTEM,
  plainColumn,
  type HostTableLabels,
} from './net-tables.js'
import { useNetT } from './use-net-t.js'

type HostRoute =
  | { readonly kind: 'detail'; readonly hostId: string }
  | { readonly kind: 'form'; readonly hostId: string | null }
  | { readonly kind: 'key'; readonly hostId: string }
  | { readonly kind: 'share'; readonly hostId: string }
  | { readonly kind: 'identity' }

export function HostsTab({
  hosts,
  known,
  identities,
  directory,
  browsable,
  reloadAll,
}: {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly known: NetData<readonly NetKnownHostRow[]>
  readonly identities: NetData<readonly NetIdentityRow[]>
  readonly directory: NetData<NetNodeDirectory>
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  readonly reloadAll: () => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const [stack, setStack] = useState<RouteStack<HostRoute>>([])
  const [draft, setDraft] = useState<HostDraft>(NEW_HOST_DRAFT)
  const route = topRoute(stack)
  const pop = (): void => setStack((s) => popRoute(s))
  const push = (next: HostRoute): void => setStack((s) => pushRoute(s, next))

  const hostList = hosts.data ?? []
  const knownList = known.data ?? []
  const hostById = (id: string): NetHostRow | undefined => hostList.find((h) => h.id === id)

  const rows = useMemo(
    () => buildHostRows(hostList, knownList, directory.data),
    [hostList, knownList, directory.data],
  )
  const labels = useMemo(
    (): HostTableLabels => ({
      label: t('net.host.name'),
      address: t('net.host.address'),
      system: t('net.host.system'),
      reach: t('net.host.reachedFrom'),
      offers: t('net.host.offers'),
      key: t('net.detail.hostKey'),
      filterSystem: t('net.host.system'),
      filterKey: t('net.key.confirmed'),
      systemName: (s) => t(`net.system.${s}`),
      keyName: (row) =>
        row.keyState === 'pinned' ? t('net.key.confirmed') : t('net.key.notConfirmed'),
    }),
    [t],
  )
  const definition = useMemo(() => buildHostTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const openForm = (hostId: string | null): void => {
    const host = hostId === null ? undefined : hostById(hostId)
    setDraft(host === undefined ? NEW_HOST_DRAFT : draftOf(host))
    push({ kind: 'form', hostId })
  }

  const removeHost = async (row: HostRow): Promise<void> => {
    const ok = await confirm({
      title: t('net.host.removeTitle', { host: row.label }),
      message: t('net.host.removeMessage'),
      confirmLabel: t('net.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      await actions.removeHost(row.host.id)
      reloadAll()
    } catch (err: unknown) {
      notice({ title: t('net.removeFailed'), message: errorText(err) })
    }
  }

  const changed = (): void => {
    reloadAll()
  }

  const identityList = identities.data ?? []
  const savedIdentity = (saved: NetIdentityRow): void => {
    setDraft((d) => ({ ...d, identityId: saved.id }))
    identities.reload()
    pop()
  }
  const afterSave = (): void => {
    changed()
    pop()
  }

  if (route !== null && route.kind === 'identity') {
    return <IdentityEditor identity={null} onClose={pop} onSaved={savedIdentity} />
  }
  if (route !== null && route.kind === 'form' && route.hostId === null) {
    return (
      <HostForm
        host={null}
        initial={NEW_HOST_DRAFT}
        draft={draft}
        onDraft={setDraft}
        identities={identityList}
        directory={directory.data}
        pinned={false}
        onNewIdentity={() => push({ kind: 'identity' })}
        onClose={pop}
        onSaved={afterSave}
      />
    )
  }
  if (route !== null && route.hostId !== null) {
    const host = hostById(route.hostId)
    // The host is gone (removed elsewhere): the list shows instead and the stale route is dropped on the next push.
    if (host !== undefined) {
      if (route.kind === 'detail') {
        return (
          <HostWorkspace
            host={host}
            hosts={hostList}
            known={knownList}
            identities={identityList}
            directory={directory.data}
            browsable={browsable}
            onClose={pop}
            onEdit={() => openForm(host.id)}
            onCheckKey={() => push({ kind: 'key', hostId: host.id })}
            onAddShare={() => push({ kind: 'share', hostId: host.id })}
            onChanged={changed}
            onRemoved={afterSave}
          />
        )
      }
      if (route.kind === 'form') {
        return (
          <HostForm
            host={host}
            initial={draftOf(host)}
            draft={draft}
            onDraft={setDraft}
            identities={identityList}
            directory={directory.data}
            pinned={pinOf(host, knownList) !== null}
            onNewIdentity={() => push({ kind: 'identity' })}
            onClose={pop}
            onSaved={afterSave}
          />
        )
      }
      if (route.kind === 'key')
        return <HostKeyScreen host={host} onClose={pop} onChanged={changed} />
      return (
        <PromptScreen
          onClose={pop}
          request={{
            title: t('net.share.addTitle', { host: host.label }),
            label: t('net.share.name'),
            initial: '',
            hint: t('net.share.addMessage'),
            confirmLabel: t('net.share.add'),
            validate: (value) => (value.trim().length > 0 ? null : t('net.share.nameRequired')),
            onSubmit: async (value) => {
              await actions.addShare(host.id, value.trim())
              changed()
            },
          }}
        />
      )
    }
  }

  const loading = hosts.data === undefined && hosts.error === null
  const add = (): void => openForm(null)
  const columns: readonly KitColumn<HostRow>[] = [
    plainColumn(definition, 'label', labels.label, 'primary', 'flex'),
    plainColumn(definition, 'address', labels.address, 'detail', 180),
    plainColumn(definition, 'system', labels.system, 'detail', 110),
    plainColumn(definition, 'reach', labels.reach, 'hidden', 120),
    plainColumn(definition, 'offers', labels.offers, 'hidden', 140),
    plainColumn(definition, 'key', labels.key, 'hidden', 140),
  ]

  return (
    <SectionRoot
      title={t('net.sections.hosts')}
      {...(loading ? {} : { subtitle: t('net.hosts.subtitle', { count: rows.length }) })}
      actions={
        loading
          ? []
          : [
              {
                id: 'add',
                icon: 'plus',
                label: t('net.host.add'),
                onPress: add,
              },
            ]
      }
      scroll={false}
    >
      <View style={styles.fill}>
        <DataList
          table={table}
          sortColumns={sortColumns}
          columns={columns}
          keyExtractor={(row: HostRow) => row.key}
          defaultOrder={(row: HostRow) => row.label}
          searchPlaceholder={t('net.hosts.search')}
          optionLabel={(filterId, value) => {
            if (filterId === HOST_FILTER_SYSTEM) return t(`net.system.${value}`)
            if (filterId === HOST_FILTER_KEY)
              return value === 'true' ? t('net.key.confirmed') : t('net.key.notConfirmed')
            return undefined
          }}
          emptyText={t('net.hosts.noMatch')}
          state={loading ? 'loading' : hosts.error !== null ? 'error' : 'ready'}
          error={{
            message: `${t('net.hosts.loadFailed')}\n${hosts.error ?? ''}`,
            onRetry: hosts.reload,
          }}
          empty={{
            icon: 'network',
            title: t('net.hosts.none'),
            body: t('net.hosts.noneHint'),
            action: { label: t('net.host.add'), onPress: add },
          }}
          onRowPress={(row: HostRow) => push({ kind: 'detail', hostId: row.host.id })}
          renderRow={(row: HostRow, fold) => (
            <DataListRow
              title={row.label}
              subtitle={fold.detail}
              thumbnail={{ glyph: 'monitor' }}
              status={row.keyState === 'pinned' ? 'success' : 'warning'}
              onPress={() => push({ kind: 'detail', hostId: row.host.id })}
              badges={[{ label: t(`net.system.${row.system}`), muted: true }]}
              menu={[
                {
                  id: 'edit',
                  label: t('net.edit'),
                  icon: 'pencil',
                  onPress: () => openForm(row.host.id),
                },
                {
                  id: 'key',
                  label: t('net.key.check'),
                  icon: 'info',
                  onPress: () => push({ kind: 'key', hostId: row.host.id }),
                },
                {
                  id: 'remove',
                  label: t('net.remove'),
                  icon: 'trash',
                  destructive: true,
                  onPress: () => void removeHost(row),
                },
              ]}
            />
          )}
        />
      </View>
    </SectionRoot>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
