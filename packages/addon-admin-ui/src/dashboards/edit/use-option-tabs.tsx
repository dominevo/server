/** The two tabs every widget has beside its own settings: how it looks, and when it is shown. */
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { type ReactNode, useState } from 'react'
import type { WidgetOptions } from '../model/draft'
import { type LookAbilities, LookFields } from './LookFields'
import type { SettingsTab } from './SettingsDialog'
import { type Editing, VisibilityFields } from './VisibilityFields'
import {
  isUnfinished,
  showsToNobody,
  type VisibilityDraft,
  visibilityDraftOf,
  withVisibility,
} from './visibility-draft'
import { lookDraftOf, withLook } from './widget-options'

export interface OptionTabsProps {
  readonly widget: DashboardWidget
  /** What it is called without a name of its own. */
  readonly ownName: string
  /** The other pages of the dashboard. */
  readonly pages: readonly DashboardPage[]
  readonly editing: Editing
}

export interface OptionTabs {
  /** The name chosen for it, as typed. */
  readonly title: string
  readonly options: WidgetOptions
  /** The tab with something to finish before it can be kept. */
  readonly unfinished: SettingsTab | null
  readonly tabs: (can: LookAbilities) => Readonly<Record<'look' | 'rule', ReactNode>>
}

/** A rule nobody touched can be one this version does not understand: it stays as it is. */
function mustFinish(widget: DashboardWidget, draft: VisibilityDraft): boolean {
  return showsToNobody(draft) || (draft.when !== widget.visible?.when && isUnfinished(draft))
}

export function useOptionTabs({ widget, ownName, pages, editing }: OptionTabsProps): OptionTabs {
  const [look, setLook] = useState(() => lookDraftOf(widget))
  const [rule, setRule] = useState(() => visibilityDraftOf(widget.visible))
  return {
    title: look.title,
    options: { ...withLook(widget, look), visible: withVisibility(widget.visible, rule) },
    unfinished: mustFinish(widget, rule) ? 'rule' : null,
    tabs: (can) => ({
      look: <LookFields draft={look} onChange={setLook} name={ownName} pages={pages} can={can} />,
      rule: <VisibilityFields widget={widget} draft={rule} onChange={setRule} editing={editing} />,
    }),
  }
}
