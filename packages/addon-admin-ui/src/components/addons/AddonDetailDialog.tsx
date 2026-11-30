/**
 * The addon detail window: who the addon is and what runs it in the header, the
 * actions (version, update, restart, uninstall), and the tabs Overview,
 * Settings, README, Changelog, Logs and Events. A bundle drills into one of its
 * components and can step back to the bundle.
 */
import { useState, type ReactElement } from 'react'
import { ArrowLeft, ChevronDown, Download, Loader2, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EventStream,
  LogStream,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useAddonsInstallPackage,
  useAddonsRestartAddon,
} from '@dominevo/ui-library'
import type { AddonRowModel } from '../../lib/addon-row-model'
import { rosterInstallSource } from '../../lib/addon-roster'
import type { AddonListItem } from './addon-types'
import { AddonIconTile, AddonStatusChip } from './AddonCardParts'
import { AddonBadges, AddonVersionText } from './AddonCard'
import { AddonChangelogTab, AddonReadmeTab } from './AddonDocsTabs'
import { AddonOverviewTab, AddonSettingsTab } from './AddonDetailTabs'
import { AddonUninstallControls, type UninstallTargetNode } from './AddonUninstallControls'
import { AddonsJobProgress } from './AddonsJobProgress'
import { VersionPicker } from './VersionPicker'

const DETAIL_TABS = ['overview', 'settings', 'readme', 'changelog', 'logs', 'events'] as const
export type AddonDetailTab = (typeof DETAIL_TABS)[number]

function isAddonDetailTab(value: string): value is AddonDetailTab {
  return DETAIL_TABS.some((tab) => tab === value)
}

export interface AddonDetailDialogProps {
  readonly row: AddonRowModel
  readonly selectedNode: UninstallTargetNode
  readonly bulkPending: boolean
  readonly initialTab?: AddonDetailTab
  readonly onClose: () => void
  readonly onUpdate: (version: string) => void
  readonly onOpenMember: (addon: AddonListItem) => void
  /** Opens the server update, for an addon held back by a too-old server. */
  readonly onUpdateServer?: () => void
  /** Set when the window shows one component of a bundle. */
  readonly onBack?: () => void
}

function processLine(addon: AddonListItem): string | null {
  const proc = addon.process
  if (proc === undefined) return null
  return [proc.mode, proc.pid !== undefined ? `PID ${proc.pid}` : null, proc.state]
    .filter((part): part is string => part !== null)
    .join(' · ')
}

export function AddonDetailDialog({
  row,
  selectedNode,
  bulkPending,
  initialTab = 'overview',
  onClose,
  onUpdate,
  onOpenMember,
  onUpdateServer,
  onBack,
}: AddonDetailDialogProps): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<AddonDetailTab>(initialTab)
  const [pickerOpen, setPickerOpen] = useState(false)
  // The version Update installs, picked for one offered update; a new offer drops the pick.
  const [chosen, setChosen] = useState<{ readonly offer: string; readonly version: string } | null>(
    null,
  )
  const addon = row.item.addon
  const isBundle = row.item.bundle !== undefined
  const manifest = addon.manifest
  const removable = !isBundle && manifest.protected !== true && manifest.removable !== false
  const target = chosen !== null && chosen.offer === row.update ? chosen.version : row.update
  const installSource = rosterInstallSource(row.item)
  const proc = isBundle ? null : processLine(addon)
  const busy = bulkPending || row.status === 'updating'

  const restart = useAddonsRestartAddon({
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [['addons']] }),
  })
  const install = useAddonsInstallPackage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [['addons']] })
      queryClient.invalidateQueries({ queryKey: [['addonPages']] })
      queryClient.invalidateQueries({ queryKey: [['capabilities']] })
      queryClient.invalidateQueries({ queryKey: [['integrations']] })
    },
  })

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-3">
            {onBack !== undefined && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('addons.detail.back', 'Back to the bundle')}
                onClick={onBack}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </Button>
            )}
            <AddonIconTile item={row.item} />
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{row.name}</span>
                <AddonStatusChip status={row.status} />
                <AddonBadges row={row} />
              </span>
              <span className="block truncate font-mono text-[11px] font-normal text-foreground-subtle">
                {row.packageName} · <AddonVersionText row={row} />
                {proc !== null && ` · ${proc}`}
              </span>
            </span>
          </DialogTitle>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {row.progress !== null && <AddonsJobProgress progress={row.progress} />}
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={t('addons.addonCard.selectVersionToInstall', 'Select version to install')}
              onClick={() => setPickerOpen(true)}
              disabled={busy}
            >
              {t('addons.versionPicker.versions', 'Versions')}
              <ChevronDown className="h-3 w-3" aria-hidden />
            </Button>
            {row.update !== undefined && target !== undefined && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => onUpdate(target)}
              >
                {row.status === 'updating' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                ) : (
                  <Download className="h-3 w-3" aria-hidden />
                )}
                {t('addons.addonCard.updateTo', 'Update to {{target}}', { target })}
              </Button>
            )}
            {!isBundle && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={restart.isPending || bulkPending}
                onClick={() => restart.mutate({ addonId: manifest.id })}
              >
                <RefreshCw
                  className={restart.isPending ? 'h-3 w-3 animate-spin' : 'h-3 w-3'}
                  aria-hidden
                />
                {t('addons.addonCard.restart', 'Restart')}
              </Button>
            )}
            {removable && (
              <AddonUninstallControls
                packageName={manifest.packageName}
                displayName={manifest.name}
                selectedNode={selectedNode}
                disabled={bulkPending}
              />
            )}
          </div>
          {row.blocked !== undefined && (
            <div className="flex flex-wrap items-center gap-2 pt-2 text-xs text-warning">
              <span>
                {t(
                  'addons.detail.blockedNote',
                  'Version {{version}} requires server {{required}} or newer.',
                  {
                    version: row.blocked.latestVersion,
                    required: row.blocked.requiredServer,
                  },
                )}
              </span>
              {onUpdateServer !== undefined && (
                <Button type="button" size="sm" variant="outline" onClick={onUpdateServer}>
                  {t('clusterUpdate.updateServer', 'Update server')}
                </Button>
              )}
            </div>
          )}
        </DialogHeader>
        <DialogBody>
          <Tabs
            value={tab}
            onValueChange={(next) => {
              if (isAddonDetailTab(next)) setTab(next)
            }}
          >
            <TabsList>
              <TabsTrigger value="overview">{t('addons.tabs.overview', 'Overview')}</TabsTrigger>
              {!isBundle && (
                <TabsTrigger value="settings">{t('addons.tabs.settings', 'Settings')}</TabsTrigger>
              )}
              <TabsTrigger value="readme">{t('addons.tabs.readme', 'README')}</TabsTrigger>
              <TabsTrigger value="changelog">{t('addons.tabs.changelog', 'Changelog')}</TabsTrigger>
              {!isBundle && (
                <>
                  <TabsTrigger value="logs">{t('addons.addonCard.logs', 'Logs')}</TabsTrigger>
                  <TabsTrigger value="events">{t('addons.addonCard.events', 'Events')}</TabsTrigger>
                </>
              )}
            </TabsList>
            <TabsContent value="overview">
              <AddonOverviewTab
                row={row}
                onOpenMember={onOpenMember}
                onOpenChangelog={() => setTab('changelog')}
              />
            </TabsContent>
            {!isBundle && (
              <TabsContent value="settings">
                <AddonSettingsTab row={row} />
              </TabsContent>
            )}
            <TabsContent value="readme">
              {tab === 'readme' && (
                <AddonReadmeTab
                  packageName={row.packageName}
                  version={row.version}
                  update={row.update}
                  installSource={installSource}
                />
              )}
            </TabsContent>
            <TabsContent value="changelog">
              {tab === 'changelog' && (
                <AddonChangelogTab
                  packageName={row.packageName}
                  version={row.version}
                  update={row.update}
                  installSource={installSource}
                />
              )}
            </TabsContent>
            {!isBundle && (
              <>
                <TabsContent value="logs">
                  {tab === 'logs' && (
                    <LogStream addonId={manifest.id} maxHeight="max-h-96" showFilters={false} />
                  )}
                </TabsContent>
                <TabsContent value="events">
                  {tab === 'events' && (
                    <EventStream addonId={manifest.id} category="addon.*" maxHeight="max-h-96" />
                  )}
                </TabsContent>
              </>
            )}
          </Tabs>
        </DialogBody>
      </DialogContent>
      {pickerOpen && (
        <Dialog open onOpenChange={(next) => !next && setPickerOpen(false)}>
          <DialogContent width="sm" placement="sheet-on-mobile">
            <DialogBody>
              <VersionPicker
                inline
                packageName={row.packageName}
                currentVersion={row.version}
                {...(installSource !== undefined ? { installSource } : {})}
                {...(row.update !== undefined && target !== undefined
                  ? {
                      // Update flow: a row SELECTS the target, the Update button installs.
                      selectedVersion: target,
                      onSelect: (version: string) => {
                        if (row.update !== undefined) setChosen({ offer: row.update, version })
                        setPickerOpen(false)
                      },
                    }
                  : {})}
                onInstall={(version) => {
                  setPickerOpen(false)
                  install.mutate({ packageName: row.packageName, version })
                }}
                onClose={() => setPickerOpen(false)}
              />
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  )
}
