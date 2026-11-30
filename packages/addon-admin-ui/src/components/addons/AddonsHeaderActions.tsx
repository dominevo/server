/**
 * The page header's actions as ONE group: the layout switch, the secondary
 * actions (all the same button, folded into "More" on a phone) and Install, the
 * only primary one.
 */
import { type ReactElement } from 'react'
import { Download, LayoutGrid, Plus, RefreshCw, Settings2, Table2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  PageActions,
  ViewSwitch,
  type PageAction,
  type ViewSwitchOption,
} from '@dominevo/ui-library'
import type { AddonsView } from '../../hooks/useAddonsViewPreference'

export interface AddonsHeaderActionsProps {
  readonly view: AddonsView
  readonly onViewChange: (next: AddonsView) => void
  readonly checking: boolean
  readonly onCheck: () => void
  /** Auto-updates are a hub scheduler: hidden when an agent is selected. */
  readonly showAutoUpdates: boolean
  readonly onAutoUpdates: () => void
  /** Real-addon updates the node can take; Update all is left out at 0. */
  readonly updateCount: number
  readonly updatingAll: boolean
  readonly onUpdateAll: () => void
  readonly onInstall: () => void
}

export function AddonsHeaderActions(props: AddonsHeaderActionsProps): ReactElement {
  const { t } = useTranslation()
  const viewOptions: readonly ViewSwitchOption<AddonsView>[] = [
    { id: 'grid', label: t('addons.view.grid', 'Grid'), icon: LayoutGrid },
    { id: 'table', label: t('addons.view.table', 'Table'), icon: Table2 },
  ]
  const actions: readonly PageAction[] = [
    {
      id: 'check',
      label: t('admin.system.addons.checkForUpdates', 'Check for updates'),
      title: t(
        'admin.system.addons.reFetchAddonsCheckNpm',
        'Re-fetch addons + check npm for new versions',
      ),
      icon: RefreshCw,
      disabled: props.checking,
      onClick: props.onCheck,
    },
    {
      id: 'auto-updates',
      label: t('addons.autoUpdate.title', 'Auto-updates'),
      icon: Settings2,
      hidden: !props.showAutoUpdates,
      onClick: props.onAutoUpdates,
    },
    {
      id: 'update-all',
      label: t('admin.system.addons.updateAll', 'Update All ({{nonSystemUpdateCount}})', {
        nonSystemUpdateCount: props.updateCount,
      }),
      icon: Download,
      hidden: props.updateCount === 0,
      disabled: props.updatingAll,
      onClick: props.onUpdateAll,
    },
  ]
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="addons-header-actions">
      <ViewSwitch
        ariaLabel={t('addons.view.label', 'Layout')}
        value={props.view}
        onChange={props.onViewChange}
        options={viewOptions}
        testId="addons-view"
      />
      <PageActions actions={actions} moreLabel={t('common.more', 'More')} />
      <Button type="button" variant="primary" size="sm" onClick={props.onInstall}>
        <Plus className="h-3.5 w-3.5" aria-hidden />
        {t('addons.install.button', 'Install')}
      </Button>
    </div>
  )
}
