/**
 * SettingsTab — the Settings section: one list of drill-in rows (This phone, Targets, Snooze, and for an
 * admin Alarm). A row opens its page inside the section, with the toolbar's Back; the pages are the screens
 * the app already had, unchanged. A page the launch parameters name opens at once.
 */
import React, { useMemo, useState } from 'react'
import { View } from 'react-native'
import { Icon, MenuRow, useKitTheme } from '@dominevo/viewer-kit'
import { settingsPagesFor, type NcCamera, type NcMe, type NcSettingsPageId, type NcTargetInstance, roleOf } from './nc-model.js'
import type { NcData } from './nc-api.js'
import { NcBackContext, SectionRoot } from './NcUi.js'
import { TargetsTab } from './TargetsTab.js'
import { SnoozeTab } from './SnoozeTab.js'
import { useNcT } from './use-nc-t.js'

export interface SettingsTabProps {
  readonly me: NcMe
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  /** Whether the viewer carries the host API 10 phone hooks. */
  readonly phone: boolean
  /** The page the app was opened at. */
  readonly initialPage: NcSettingsPageId | null
  /** Renders a page this file does not own (This phone, Alarm); `null` = the page does not exist here. */
  readonly extraPage?: (id: NcSettingsPageId) => React.ReactElement | null
}

export function SettingsTab({
  me,
  notifiers,
  cameras,
  phone,
  initialPage,
  extraPage,
}: SettingsTabProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [page, setPage] = useState<NcSettingsPageId | null>(initialPage)
  const back = useMemo(() => (): void => setPage(null), [])
  const rows = settingsPagesFor(roleOf(me), phone).filter(
    (p) => p.id === 'targets' || p.id === 'snooze' || extraPage?.(p.id) != null,
  )

  if (page !== null) {
    const content = renderPage(page, { me, notifiers, cameras, extraPage })
    if (content !== null) {
      return <NcBackContext.Provider value={back}>{content}</NcBackContext.Provider>
    }
  }
  return (
    <SectionRoot title={t('app.sections.settings')}>
      <View testID="nc-settings-list">
        {rows.map((p) => (
          <MenuRow
            key={p.id}
            testID={`nc-settings-${p.id}`}
            label={t(p.labelKey)}
            icon={p.icon}
            trailing={<Icon name="chevron-right" size={16} color={colors.foregroundMuted} />}
            onPress={() => setPage(p.id)}
          />
        ))}
      </View>
    </SectionRoot>
  )
}

function renderPage(
  page: NcSettingsPageId,
  ctx: Pick<SettingsTabProps, 'me' | 'notifiers' | 'cameras' | 'extraPage'>,
): React.ReactElement | null {
  switch (page) {
    case 'targets':
      return <TargetsTab notifiers={ctx.notifiers} userId={ctx.me.id} />
    case 'snooze':
      return <SnoozeTab cameras={ctx.cameras} me={ctx.me} />
    default:
      return ctx.extraPage?.(page) ?? null
  }
}
