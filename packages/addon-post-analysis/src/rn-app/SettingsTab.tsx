/**
 * SettingsTab — the Settings section: the pages (This phone, Targets, Snooze, and for an admin Alarm) as the
 * kit's `SegmentedTabs`, the same strip the viewer's General settings → Server uses. The strip sits under each
 * page's own toolbar (`NcTabsContext`) and is the navigation, so there is no drill-in and no Back. The open page
 * is the app's `settings-page` place (`useNcPlaces`): a link names it, and it comes back with the app.
 */
import React, { useMemo, useRef } from 'react'
import { SegmentedTabs } from '@dominevo/viewer-kit'
import {
  settingsPagesFor,
  type NcCamera,
  type NcMe,
  type NcSettingsPageId,
  type NcTargetInstance,
  roleOf,
} from './nc-model.js'
import type { NcData } from './nc-api.js'
import { NcBackContext, NcTabGuardContext, NcTabsContext } from './NcUi.js'
import { changeTab, type TabGuardRef } from './nc-tab-guard.js'
import { TargetsTab } from './TargetsTab.js'
import { SnoozeTab } from './SnoozeTab.js'
import type { NcPagePlace } from './use-nc-places.js'
import { useNcT } from './use-nc-t.js'

export interface SettingsTabProps {
  readonly me: NcMe
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  /** Whether the viewer carries the host API 10 phone hooks. */
  readonly phone: boolean
  readonly place: NcPagePlace
  /** Renders a page this file does not own (This phone, Alarm); `null` = the page does not exist here. */
  readonly extraPage?: (id: NcSettingsPageId) => React.ReactElement | null
}

export function SettingsTab({
  me,
  notifiers,
  cameras,
  phone,
  place,
  extraPage,
}: SettingsTabProps): React.JSX.Element {
  const t = useNcT()
  const pages = settingsPagesFor(roleOf(me), phone).filter(
    (p) => p.id === 'targets' || p.id === 'snooze' || extraPage?.(p.id) != null,
  )
  const guard = useRef<TabGuardRef['current']>(null)
  const { page: chosen, open: setChosen } = place
  // A page that does not exist for this person or viewer falls back to the first one.
  const page = pages.find((p) => p.id === chosen)?.id ?? pages[0]?.id ?? null
  const tabs = useMemo(
    () => (
      <SegmentedTabs<NcSettingsPageId>
        testID="nc-settings-tabs"
        options={pages.map((p) => ({ id: p.id, label: t(p.labelKey), icon: p.icon }))}
        value={page ?? 'targets'}
        onChange={(id) => void changeTab(guard, () => setChosen(id))}
      />
    ),
    // `pages` is rebuilt every render from stable inputs: its ids and the language decide the strip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages.map((p) => p.id).join(','), page, t, setChosen],
  )
  const content = page === null ? null : renderPage(page, { me, notifiers, cameras, extraPage })
  // The Alarm page's own Back (leaving its draft) returns to the first tab.
  const back = useMemo(() => (): void => setChosen(null), [setChosen])
  return (
    <NcBackContext.Provider value={back}>
      <NcTabGuardContext.Provider value={guard}>
        <NcTabsContext.Provider value={tabs}>{content}</NcTabsContext.Provider>
      </NcTabGuardContext.Provider>
    </NcBackContext.Provider>
  )
}

function renderPage(
  page: NcSettingsPageId,
  ctx: Pick<SettingsTabProps, 'me' | 'notifiers' | 'cameras' | 'extraPage'>,
): React.ReactElement | null {
  switch (page) {
    case 'targets':
      return <TargetsTab notifiers={ctx.notifiers} isAdmin={roleOf(ctx.me) === 'admin'} />
    case 'snooze':
      return <SnoozeTab cameras={ctx.cameras} me={ctx.me} />
    default:
      return ctx.extraPage?.(page) ?? null
  }
}
