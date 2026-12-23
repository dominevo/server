/**
 * HostsTab — the hosts of the registry as ONE table (the kit's `DataList` over a headless definition) with
 * search and System / Key filters, plus every screen a host leads to, pushed over the list: detail, add and
 * edit (one Save / Discard form), the fingerprint check, the remove-host confirm and the sign-in editor (so a
 * host form can create the sign-in it needs without losing its draft). Saving a new host opens its page.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  DataList,
  DataListRow,
  Section,
  StatusPill,
  type KitColumn,
  type KitGroupBy,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { HostWorkspace } from './HostWorkspace.js'
import { ConnectFlow } from './ConnectFlow.js'
import { HostForm } from './HostForm.js'
import { HostKeyScreen } from './HostKeyScreen.js'
import { IdentityEditor } from './IdentityEditor.js'
import { FavouriteStar, SectionRoot } from './NetUi.js'
import { hostChipKind } from './net-chip.js'
import { keyStatus } from './net-status.js'
import { ProtocolChip } from './ProtocolChip.js'
import { RemoveHostScreen } from './RemoveHostScreen.js'
import { type NetData, useNetActions } from './net-api.js'
import { useProblem } from './NetProblem.js'
import { problemOfError } from './net-problem.js'
import {
  buildHostRows,
  draftOf,
  NEW_HOST_DRAFT,
  pinOf,
  favouriteKept,
  toFavouriteBody,
  type HostDraft,
  type HostRow,
} from './net-model.js'
import { popRoute, pushRoute, replaceTop, topRoute, type RouteStack } from './net-routes.js'
import { removableWithHost } from './net-setup.js'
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
  LIST_GROUP_KEY,
  plainColumn,
  type HostTableLabels,
} from './net-tables.js'
import { ICON, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

type HostRoute =
  | { readonly kind: 'detail'; readonly hostId: string }
  | { readonly kind: 'form'; readonly hostId: string | null }
  | { readonly kind: 'key'; readonly hostId: string }
  | { readonly kind: 'remove'; readonly hostId: string }
  | { readonly kind: 'identity' }

export function HostsTab({
  hosts,
  known,
  identities,
  directory,
  browsable,
  reloadAll,
  onPick,
  onSettings,
  onScreen,
}: {
  readonly hosts: NetData<readonly NetHostRow[]>
  readonly known: NetData<readonly NetKnownHostRow[]>
  readonly identities: NetData<readonly NetIdentityRow[]>
  readonly directory: NetData<NetNodeDirectory>
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  readonly reloadAll: () => void
  /**
   * The host picker of the multi-host shell: a row opens that host as a tab instead of the settings page, and a
   * host just created opens the same way.
   */
  readonly onPick?: (host: NetHostRow) => void
  /** The picker's gear: the general settings (sign-ins). */
  readonly onSettings?: () => void
  /** A screen with its own title is open over the list (add, detail, trust): a sheet holding the list drops its header. */
  readonly onScreen?: (open: boolean) => void
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const [stack, setStack] = useState<RouteStack<HostRoute>>([])
  const [draft, setDraft] = useState<HostDraft>(NEW_HOST_DRAFT)
  /** The host just created, until the hub's list carries it: its page opens at once. */
  const [created, setCreated] = useState<NetHostRow | null>(null)
  const route = topRoute(stack)
  const screenOpen = route !== null
  useEffect(() => {
    onScreen?.(screenOpen)
  }, [screenOpen, onScreen])
  const pop = (): void => setStack((s) => popRoute(s))
  const push = (next: HostRoute): void => setStack((s) => pushRoute(s, next))

  const hostList = hosts.data ?? []
  const knownList = known.data ?? []
  const hostById = (id: string): NetHostRow | undefined =>
    hostList.find((h) => h.id === id) ??
    (created !== null && created.id === id ? created : undefined)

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
      filterKey: t('net.detail.hostKey'),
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

  const changed = (): void => {
    reloadAll()
  }

  const actions = useNetActions()
  const problem = useProblem()
  const notice = useNotice()
  // save-discard: a favourite is a one-tap mark on a list row, kept on the hub at once; there is no draft to discard
  const markFavourite = (host: NetHostRow, favourite: boolean): void => {
    actions
      .updateHost(toFavouriteBody(host, favourite))
      .then((saved) => {
        changed()
        // A hub that does not know favourites saves the machine and drops the mark: say it.
        if (!favouriteKept(saved, favourite))
          notice({
            title: t('net.favourite.notKeptTitle'),
            message: t('net.favourite.notKept'),
          })
      })
      .catch((err: unknown) => problem(problemOfError('save', err)))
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
  /** A new host opens on its own page, where it is tested and finished; an edit returns to where it came from. */
  const afterCreate = (saved: NetHostRow | null): void => {
    changed()
    if (saved === null) {
      pop()
      return
    }
    if (onPick !== undefined) {
      pop()
      onPick(saved)
      return
    }
    setCreated(saved)
    setStack((s) => replaceTop(s, { kind: 'detail', hostId: saved.id }))
  }

  if (route !== null && route.kind === 'identity') {
    return <IdentityEditor identity={null} onClose={pop} onSaved={savedIdentity} />
  }
  if (route !== null && route.kind === 'form' && route.hostId === null) {
    return (
      <ConnectFlow
        identities={identityList}
        directory={directory.data}
        onClose={(saved) => {
          if (saved) changed()
          pop()
        }}
        onDone={afterCreate}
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
        <RemoveHostScreen
          host={host}
          removableIdentity={removableWithHost(host, hostList, identityList)}
          onClose={pop}
          onRemoved={afterSave}
        />
      )
    }
  }

  const loading = hosts.data === undefined && hosts.error === null
  const add = (): void => openForm(null)
  const open = (host: NetHostRow): void =>
    onPick === undefined ? push({ kind: 'detail', hostId: host.id }) : onPick(host)
  const columns: readonly KitColumn<HostRow>[] = [
    {
      ...plainColumn(definition, 'label', labels.label, 'primary', 'flex'),
      cell: (row: HostRow) => (
        <View style={styles.nameCell}>
          <ProtocolChip kind={hostChipKind(row.host)} />
          <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
            {row.label}
          </Text>
        </View>
      ),
    },
    plainColumn(definition, 'address', labels.address, 'detail', 180),
    plainColumn(definition, 'system', labels.system, 'detail', 110),
    plainColumn(definition, 'reach', labels.reach, 'hidden', 120),
    plainColumn(definition, 'offers', labels.offers, 'hidden', 140),
    {
      ...plainColumn(definition, 'key', labels.key, 'hidden', 140),
      cell: (row: HostRow) => <KeyPill state={row.keyState} />,
    },
  ]
  const groupBy: KitGroupBy<HostRow> = {
    key: () => LIST_GROUP_KEY,
    label: () =>
      t('net.group.count', {
        name: t('net.sections.hosts').toUpperCase(),
        count: table.rows.length,
      }),
  }

  return (
    <SectionRoot
      title={t('net.sections.hosts')}
      {...(loading ? {} : { subtitle: t('net.hosts.subtitle', { count: rows.length }) })}
      actions={[
        ...(loading ? [] : [{ id: 'add', icon: 'plus', label: t('net.host.add'), onPress: add }]),
        ...(onSettings === undefined
          ? []
          : [
              {
                id: 'settings',
                icon: 'settings',
                label: t('net.picker.settings'),
                onPress: onSettings,
              },
            ]),
      ]}
      scroll={false}
    >
      <View style={styles.fill}>
        <DataList
          table={table}
          sortColumns={sortColumns}
          columns={columns}
          keyExtractor={(row: HostRow) => row.key}
          defaultOrder={(row: HostRow) => row.label}
          groupBy={groupBy}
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
          onRowPress={(row: HostRow) => open(row.host)}
          renderRow={(row: HostRow, fold) => (
            <Section>
              <View style={styles.hostRow}>
                <View style={styles.chipSlot}>
                  <ProtocolChip kind={hostChipKind(row.host)} />
                </View>
                <View style={styles.rowFill}>
                  <DataListRow
                    title={row.label}
                    subtitle={fold.detail}
                    onPress={() => open(row.host)}
                    menu={[
                      {
                        id: 'edit',
                        label: t('net.edit'),
                        icon: 'pencil',
                        onPress: () => openForm(row.host.id),
                      },
                      {
                        id: 'favourite',
                        label: row.host.favourite
                          ? t('net.favourite.remove')
                          : t('net.favourite.add'),
                        icon: 'star',
                        onPress: () => markFavourite(row.host, !row.host.favourite),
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
                        onPress: () => push({ kind: 'remove', hostId: row.host.id }),
                      },
                    ]}
                  />
                  <View style={styles.pillRow}>
                    <KeyPill state={row.keyState} />
                    {row.host.favourite ? (
                      <View
                        style={styles.favourite}
                        accessibilityLabel={t('net.favourite.mark')}
                        testID={`net-host-favourite:${row.host.id}`}
                      >
                        <FavouriteStar size={ICON.sm} />
                        <Text style={[styles.favouriteText, { color: colors.foregroundMuted }]}>
                          {t('net.favourite.mark')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </Section>
          )}
        />
      </View>
    </SectionRoot>
  )
}

/** The host's fingerprint state as a labelled pill: confirmed is online, not confirmed is degraded. */
function KeyPill({ state }: { readonly state: HostRow['keyState'] }): React.JSX.Element {
  const t = useNetT()
  return (
    <StatusPill
      status={keyStatus(state)}
      label={state === 'pinned' ? t('net.key.confirmed') : t('net.key.pillNotConfirmed')}
    />
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The pill shares the text column with the row, inset like the row's own text.
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingLeft: SPACING.lg,
    paddingBottom: SPACING.lg,
  },
  favourite: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  favouriteText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  hostRow: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: SPACING.lg },
  chipSlot: { paddingTop: SPACING.md },
  rowFill: { flex: 1 },
  nameCell: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium, flexShrink: 1 },
})
