/**
 * The ONE draft of a device's Customize tab (D1098, rule planning#675): every
 * section (the composition table, linked devices, linked actions, triggered by,
 * the identity row, the owner) keeps its edits as local dirty state and
 * registers them with the page's single Save / Discard bar — the same
 * `PageSaveProvider` System → Settings uses (planning#1008). Save writes each
 * dirty section in turn (each sends the stamp it read and chains the one the
 * write returned), every one is attempted, and a refused section keeps its
 * draft and is named in the alert while the others stay saved. Discard resets
 * every section to the server state.
 */
import type { ReactNode } from 'react'
import { PageSaveProvider, usePageSaveSection } from '../../settings/page-save'

/** What a section hands the bar. `save` resolves to the refusal reason, or null when it wrote. */
export interface DraftSection {
  readonly pendingCount: number
  /** Names the section in the refusal the bar shows ("Triggered by: <reason>"). */
  readonly label?: string
  readonly save: () => Promise<string | null>
  readonly discard: () => void
}

/** Registers a section's dirty state with the tab's bar. Outside a provider the section stands alone. */
export function useDraftSection(id: string, section: DraftSection): void {
  usePageSaveSection(id, {
    label: section.label ?? id,
    pendingCount: section.pendingCount,
    save: async () => {
      const reason = await section.save()
      if (reason !== null) throw new Error(reason)
    },
    discard: section.discard,
  })
}

export interface CustomizeDraftProviderProps {
  readonly children: ReactNode
  /** The section ids in the order Save writes them. */
  readonly order: readonly string[]
}

export function CustomizeDraftProvider({
  children,
  order,
}: CustomizeDraftProviderProps): ReactNode {
  return <PageSaveProvider order={order}>{children}</PageSaveProvider>
}
