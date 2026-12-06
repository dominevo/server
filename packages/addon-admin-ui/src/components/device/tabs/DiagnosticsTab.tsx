/**
 * The device page's Diagnostics tab: the four console panels (logs, REPL,
 * events, state) as a segmented control on `?sub=`. Logs is the default; a
 * `?sub=` this tab does not know (a leftover of another tab) opens Logs too.
 */
import { Tabs, TabsList, TabsTrigger } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import {
  EventsPanelContent,
  LogsPanelContent,
  ReplPanelContent,
  StatePanelContent,
} from '../PanelContent'

export const DIAGNOSTICS_SUB_TABS = [
  { id: 'logs', labelKey: 'common.logs' },
  { id: 'repl', labelKey: 'deviceDetail.repl' },
  { id: 'events', labelKey: 'common.events' },
  { id: 'state', labelKey: 'common.state' },
] as const

export type DiagnosticsSubTabId = (typeof DIAGNOSTICS_SUB_TABS)[number]['id']

/** The panel a `?sub=` value names; anything else is the default, Logs. */
export function resolveDiagnosticsSub(sub: string | null): DiagnosticsSubTabId {
  const known = DIAGNOSTICS_SUB_TABS.find((s) => s.id === sub)
  return known?.id ?? 'logs'
}

export interface DiagnosticsTabProps {
  readonly deviceId: number
  readonly isContainer: boolean
  readonly activeSubTab: string | null
  readonly onSubTabChange: (id: string) => void
}

export function DiagnosticsTab({
  deviceId,
  isContainer,
  activeSubTab,
  onSubTabChange,
}: DiagnosticsTabProps) {
  const { t } = useTranslation()
  const active = resolveDiagnosticsSub(activeSubTab)
  return (
    <div className="flex min-h-96 flex-1 flex-col gap-3">
      <Tabs value={active} onValueChange={onSubTabChange} appearance="pills">
        <TabsList>
          {DIAGNOSTICS_SUB_TABS.map(({ id, labelKey }) => (
            <TabsTrigger key={id} value={id}>
              {t(labelKey)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface">
        {active === 'logs' && (
          <LogsPanelContent
            deviceId={deviceId}
            containerDeviceId={isContainer ? deviceId : undefined}
          />
        )}
        {active === 'repl' && <ReplPanelContent deviceId={deviceId} />}
        {active === 'events' && <EventsPanelContent deviceId={deviceId} />}
        {active === 'state' && <StatePanelContent deviceId={deviceId} />}
      </div>
    </div>
  )
}
