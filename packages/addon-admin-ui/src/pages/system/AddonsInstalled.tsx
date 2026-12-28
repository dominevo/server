/**
 * The Addons page: every installed addon as a card (or a table row), grouped in
 * sections, with the addon's own window one click away. This file only composes:
 * the roster rules live in `lib/addon-roster`, updates in `useAddonUpdates`,
 * filters in `useAddonsFilters`, the pieces in `components/addons/`.
 */
import { tolerantFilter } from '@dominevo/types'
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loader2, Puzzle } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  useAddonsForceRefresh,
  useAddonsInstallPackage,
  useAddonsList,
  useAddonsReloadPackages,
  useClusterNodes,
  useIntegrationsGetAvailableTypes,
  useNodesClusterAddonStatus,
  useModalUrlFlag,
  useModalUrlOpenState,
} from '@dominevo/ui-library'
import { AdminPage } from '../../components/AdminPage'
import { AddonDetailDialog } from '../../components/addons/AddonDetailDialog'
import type { AddonListItem } from '../../components/addons/addon-types'
import { AddonsAttentionBands } from '../../components/addons/AddonsAttentionBands'
import { AddonsHeaderActions } from '../../components/addons/AddonsHeaderActions'
import { AddonsSections } from '../../components/addons/AddonsSections'
import { AddonsToolbar } from '../../components/addons/AddonsToolbar'
import { AutoUpdateDialog } from '../../components/addons/AutoUpdateDialog'
import {
  InstallAddonDialog,
  type InstallAddonTarget,
} from '../../components/addons/InstallAddonDialog'
import { InstallAddonsDialog } from '../../components/addons/InstallAddonsDialog'
import { NodeOnlyPackagesPanel } from '../../components/addons/NodeOnlyPackagesPanel'
import { ClusterUpdateDialog } from '../../components/cluster/ClusterUpdateDialog'
import { StaleNodeNotice } from '../../components/shared/StaleNodeNotice'
import { useAddonUpdates } from '../../hooks/useAddonUpdates'
import { useAddonsFilters } from '../../hooks/useAddonsFilters'
import { useAddonsViewPreference } from '../../hooks/useAddonsViewPreference'
import { useNodeUrlSelection } from '../../hooks/useNodeUrlSelection'
import { filterIntegrationAddons } from '../../lib/addon-kind-filter'
import { addonProcessProblem } from '../../lib/addon-process-problem'
import { buildRowModel, type AddonRowModel } from '../../lib/addon-row-model'
import {
  type RosterItem,
  type RosterSort,
  addonHealthFailed,
  addonSourceBucket,
  buildRoster,
  isAddonForNode,
  normaliseAddon,
  rosterMembers,
  sortRoster,
} from '../../lib/addon-roster'
import { isFrameworkPackage } from '../../lib/framework-packages'
import type { SelectableNode } from '../../lib/node-url-selection'
import { AvailableToInstall } from './CapabilityCatalog'

/**
 * The node the page falls back to before any topology has arrived. The hub is
 * the one node that certainly exists (it serves this page); it is never drawn as
 * a CHOICE, only used to keep the queries pointed somewhere real.
 */
const BOOTSTRAP_HUB: SelectableNode = { id: 'hub', name: 'Hub', isHub: true, isOnline: true }

const hasError = (addon: AddonListItem): boolean =>
  addonProcessProblem(addon.process) !== null || addonHealthFailed(addon)

function capabilitiesOf(addon: AddonListItem): readonly string[] {
  return addon.manifest.capabilities.map((c) => (typeof c === 'string' ? c : c.name))
}

export interface AddonsInstalledPageProps {
  /** The tab strip of the Addons page, drawn in this page's header. */
  readonly nav?: ReactNode
}

export function AddonsInstalledPage({ nav }: AddonsInstalledPageProps = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const filters = useAddonsFilters()
  const preference = useAddonsViewPreference()

  const { data: clusterStatus } = useNodesClusterAddonStatus(undefined)
  // The SAME list `NodePicker` renders, so the node the operator sees selected
  // and the node this page queries can never be two different answers.
  const { nodes: clusterNodes } = useClusterNodes()
  const nodes: readonly SelectableNode[] = clusterNodes.length > 0 ? clusterNodes : [BOOTSTRAP_HUB]
  const { selection, selectNode, requestedNodeId } = useNodeUrlSelection(nodes)
  const selectedNode: SelectableNode = selection.node ?? BOOTSTRAP_HUB
  // Only claim a link named a node we do not have once the topology has arrived.
  const staleNodeId = clusterNodes.length > 0 ? selection.staleNodeId : null

  const { data: rawAddons, isLoading, isError } = useAddonsList({ nodeId: selectedNode.id })
  const forceRefresh = useAddonsForceRefresh()
  const reloadPackages = useAddonsReloadPackages()
  const checking = forceRefresh.isPending || reloadPackages.isPending
  const reload = async (): Promise<void> => {
    await forceRefresh.mutateAsync({ nodeId: selectedNode.id })
    await reloadPackages.mutateAsync()
    queryClient.invalidateQueries({ queryKey: [['addons']] })
  }
  // A fresh update check on every visit: right after an `npm publish` the first
  // visit surfaces the new version. Mount-only, against the node the link named
  // (at mount the topology has usually not arrived).
  const onMountRefresh = useRef(forceRefresh)
  onMountRefresh.current = forceRefresh
  const mountNodeId = useRef(requestedNodeId ?? 'hub')
  useEffect(() => {
    onMountRefresh.current.mutate({ nodeId: mountNodeId.current })
  }, [])

  const updates = useAddonUpdates({ id: selectedNode.id, isHub: selectedNode.isHub })

  const { data: integrationTypes } = useIntegrationsGetAvailableTypes(undefined)
  // null = the integration types have not answered (not "no integrations").
  const integrationAddonIds = useMemo<ReadonlySet<string> | null>(
    () => (integrationTypes === undefined ? null : new Set(integrationTypes.map((a) => a.addonId))),
    [integrationTypes],
  )

  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search).trim()
  const [sortBy, setSortBy] = useState<RosterSort>('type')

  const addonList = useMemo(
    () => (rawAddons ?? []).map(normaliseAddon).filter((a): a is AddonListItem => a !== null),
    [rawAddons],
  )

  // Real addons for this node; framework packages are managed from Server management.
  const base = useMemo(() => {
    let result: readonly AddonListItem[] = addonList.filter(
      (a) => !isFrameworkPackage(a.manifest.packageName),
    )
    if (!selectedNode.isHub) {
      result = result.filter((a) => isAddonForNode(a.placement, selectedNode.isHub))
    }
    if (filters.capability !== null) {
      result = result.filter((a) => capabilitiesOf(a).includes(filters.capability ?? ''))
    }
    if (deferredSearch !== '') {
      result = tolerantFilter(result, deferredSearch, (a) => ({
        name: a.manifest.name,
        details: [a.manifest.description],
        codes: [a.manifest.packageName],
      }))
    }
    return result
  }, [addonList, selectedNode.isHub, filters.capability, deferredSearch])

  const updatableCount = base.filter((a) => updates.updateMap.has(a.manifest.packageName)).length
  const errorCount = base.filter(hasError).length

  const filtered = useMemo(() => {
    let result = base
    if (filters.integrationsOnly) {
      result = [...filterIntegrationAddons(result, integrationAddonIds)]
    }
    if (filters.updatableOnly) {
      result = result.filter((a) => updates.updateMap.has(a.manifest.packageName))
    }
    if (filters.source !== null) {
      result = result.filter((a) => addonSourceBucket(a.installSource) === filters.source)
    }
    if (filters.errorOnly) result = result.filter(hasError)
    return result
  }, [
    base,
    filters.integrationsOnly,
    filters.updatableOnly,
    filters.source,
    filters.errorOnly,
    integrationAddonIds,
    updates.updateMap,
  ])

  const rowContext = useMemo(
    () => ({
      updateMap: updates.updateMap,
      blockedMap: updates.blockedMap,
      clusterStatus,
      progressByPackage: updates.jobProgressByPackage,
      isPackageBusy: updates.isPackageBusy,
      integrationAddonIds,
    }),
    [updates, clusterStatus, integrationAddonIds],
  )
  const rows = useMemo<readonly AddonRowModel[]>(
    () =>
      sortRoster(buildRoster(filtered, preference.grouped), sortBy).map((item) =>
        buildRowModel(item, rowContext),
      ),
    [filtered, preference.grouped, sortBy, rowContext],
  )

  // ── The detail window: one roster entry, or one component of a bundle ──
  // URL-owned (`?detail=<rowKey>`): Back closes the detail window.
  const detailModal = useModalUrlFlag('detail')
  const openKey = detailModal.value
  const setOpenKey = (next: string | null): void => {
    if (next === null) detailModal.close()
    else detailModal.openModal(next)
  }
  const [memberId, setMemberId] = useState<string | null>(null)
  // Resolved against the roster the node owns, not the filtered one: an update that moves the row
  // out of `?updatable=1` must not close the window.
  const openRow = useMemo<AddonRowModel | undefined>(() => {
    if (openKey === null) return undefined
    const shown = rows.find((r) => r.key === openKey)
    if (shown !== undefined) return shown
    const nodeAddons = addonList.filter(
      (a) =>
        !isFrameworkPackage(a.manifest.packageName) &&
        (selectedNode.isHub || isAddonForNode(a.placement, selectedNode.isHub)),
    )
    const item = buildRoster(nodeAddons, preference.grouped).find((i) => i.key === openKey)
    return item === undefined ? undefined : buildRowModel(item, rowContext)
  }, [openKey, rows, addonList, selectedNode.isHub, preference.grouped, rowContext])
  const member =
    openRow === undefined || memberId === null
      ? undefined
      : rosterMembers(openRow.item).find((a) => a.manifest.id === memberId)
  const shownRow: AddonRowModel | undefined =
    member === undefined
      ? openRow
      : buildRowModel({ key: member.manifest.id, addon: member } satisfies RosterItem, rowContext)
  // `?addon=<id>` (a global-search hit on an addon's settings) opens that addon's detail window
  // once, as soon as the roster has it.
  const [searchParams] = useSearchParams()
  const requestedAddon = searchParams.get('addon')
  const handledAddon = useRef<string | null>(null)
  useEffect(() => {
    if (requestedAddon === null || handledAddon.current === requestedAddon) return
    const row = rows.find((r) =>
      rosterMembers(r.item).some((a) => a.manifest.id === requestedAddon),
    )
    if (row === undefined) return
    handledAddon.current = requestedAddon
    setOpenKey(row.key)
    setMemberId(row.key === requestedAddon ? null : requestedAddon)
  }, [requestedAddon, rows])
  const closeDetail = (): void => {
    setOpenKey(null)
    setMemberId(null)
  }

  // ── Install ──
  const [installOpen, setInstallOpen] = useModalUrlOpenState('dlg', 'install-addon')
  const [autoUpdateOpen, setAutoUpdateOpen] = useModalUrlOpenState('dlg', 'auto-updates')
  const [serverUpdateOpen, setServerUpdateOpen] = useModalUrlOpenState('dlg', 'server-update')
  const [installTarget, setInstallTarget] = useState<InstallAddonTarget | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const openInstall = (target: InstallAddonTarget): void => {
    setInstallError(null)
    setInstallTarget(target)
  }
  const install = useAddonsInstallPackage({
    onSuccess: () => {
      setInstallTarget(null)
      setInstallError(null)
      setInstallOpen(false)
      queryClient.invalidateQueries({ queryKey: [['addons']] })
      queryClient.invalidateQueries({ queryKey: [['addonPages']] })
      queryClient.invalidateQueries({ queryKey: [['capabilities']] })
      queryClient.invalidateQueries({ queryKey: [['integrations']] })
    },
    onError: (error: unknown) =>
      setInstallError(error instanceof Error ? error.message : 'Install failed'),
  })

  const blocked = [...updates.blockedMap.values()]
  const requiredServer =
    blocked
      .map((b) => b.requiredServer)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] ?? null
  const phase = isLoading ? 'pending' : isError ? 'error' : 'ready'

  return (
    <AdminPage
      icon={Puzzle}
      nav={nav}
      actions={
        <AddonsHeaderActions
          view={preference.view}
          onViewChange={preference.setView}
          checking={checking}
          onCheck={() => void reload()}
          showAutoUpdates={selectedNode.isHub}
          onAutoUpdates={() => setAutoUpdateOpen(true)}
          updateCount={updates.offerCount}
          updatingAll={updates.bulkPending}
          onUpdateAll={() => void updates.updateAll()}
          onInstall={() => setInstallOpen(true)}
        />
      }
    >
      <div className="space-y-3">
        <StaleNodeNotice staleNodeId={staleNodeId} shownNodeName={selectedNode.name} />
        <AddonsAttentionBands
          errorCount={errorCount}
          onShowErrors={() => filters.setErrorOnly(true)}
          blockedCount={blocked.length}
          requiredServer={requiredServer}
          onUpdateServer={() => setServerUpdateOpen(true)}
          updateErrors={updates.updateErrors}
          onDismissError={updates.dismissError}
          nodeOffline={selectedNode.isOnline ? null : selectedNode.name}
          bulkRestarted={updates.showBulkRestartToast}
        />
        {phase === 'ready' && (
          <div>
            <Badge variant="neutral" size="sm">
              {t('systemPage.addons.installedCount', '{{count}} installed', {
                count: addonList.length,
              })}
            </Badge>
          </div>
        )}
        <AddonsToolbar
          filters={filters}
          search={search}
          onSearch={setSearch}
          selectedNodeId={selectedNode.id}
          onSelectNode={selectNode}
          sortBy={sortBy}
          onSort={setSortBy}
          grouped={preference.grouped}
          onGrouped={preference.setGrouped}
          updatableCount={updatableCount}
          errorCount={errorCount}
        />
        {filters.capability !== null && (
          <AvailableToInstall
            capability={filters.capability}
            installing={install.isPending}
            onInstall={(addon) =>
              openInstall({
                name: addon.name,
                version: addon.version,
                description: addon.description,
              })
            }
          />
        )}
        {phase === 'pending' && (
          <div className="flex items-center gap-2 text-xs text-foreground-subtle">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t('admin.system.addons.loadingInstalled', 'Loading installed addons…')}
          </div>
        )}
        {phase === 'error' && (
          <div className="text-xs text-danger">
            {t('admin.system.addons.failedToLoadAddons', 'Failed to load addons')}
          </div>
        )}
        {phase === 'ready' && rows.length === 0 && (
          <div className="text-xs text-foreground-subtle">
            {addonList.length === 0
              ? t('admin.system.addons.noAddonsInstalled', 'No addons installed')
              : filters.capability !== null
                ? t(
                    'admin.system.addons.noInstalledAddonDeclaresThe',
                    'No installed addon declares the "{{capabilityFilter}}" capability. Any addon you can install appears under "Available to install" above.',
                    { capabilityFilter: filters.capability },
                  )
                : t('addons.empty.noMatch', 'No addons match these filters on {{name}}.', {
                    name: selectedNode.name,
                  })}
          </div>
        )}
        {phase === 'ready' && filters.capability !== null && rows.length > 0 && (
          <h2 className="text-caption uppercase tracking-wide text-foreground-subtle">
            {t('admin.system.addons.installed', 'Installed')}
          </h2>
        )}
        {phase === 'ready' && rows.length > 0 && (
          <AddonsSections
            rows={rows}
            view={preference.view}
            bulkPending={updates.bulkPending}
            onOpen={(key) => {
              setMemberId(null)
              setOpenKey(key)
            }}
            onUpdate={(row, version) => updates.update(row.packageName, version)}
          />
        )}
        <NodeOnlyPackagesPanel selectedNode={selectedNode} />
      </div>

      {shownRow !== undefined && (
        <AddonDetailDialog
          key={shownRow.key}
          row={shownRow}
          selectedNode={selectedNode}
          bulkPending={updates.bulkPending}
          onClose={closeDetail}
          onUpdate={(version) => updates.update(shownRow.packageName, version)}
          onOpenMember={(addon) => setMemberId(addon.manifest.id)}
          onUpdateServer={() => setServerUpdateOpen(true)}
          {...(member !== undefined ? { onBack: () => setMemberId(null) } : {})}
        />
      )}
      <InstallAddonsDialog
        open={installOpen}
        onOpenChange={setInstallOpen}
        installing={install.isPending}
        onPick={openInstall}
        onUploaded={() => {
          queryClient.invalidateQueries({ queryKey: [['addons']] })
          setInstallOpen(false)
          void reload()
        }}
      />
      {installTarget !== null && (
        <InstallAddonDialog
          target={installTarget}
          installing={install.isPending}
          installError={installError}
          onClose={() => setInstallTarget(null)}
          onInstall={(packageName, version) => install.mutate({ packageName, version })}
        />
      )}
      <AutoUpdateDialog open={autoUpdateOpen} onOpenChange={setAutoUpdateOpen} />
      <ClusterUpdateDialog open={serverUpdateOpen} onOpenChange={setServerUpdateOpen} />
    </AdminPage>
  )
}
