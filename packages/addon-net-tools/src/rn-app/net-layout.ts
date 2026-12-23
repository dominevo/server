/**
 * net-layout — which arrangement the app draws at a width, pure. Under the kit's wide breakpoint the app is a
 * phone: one section at a time over a bottom bar. From it on the machines stay in a list on the left and the
 * section switch moves to the top; two file panes sit side by side only where both have room.
 */
export type NetLayout = 'phone' | 'wide'

/** Two file panes next to the machine list need this much window. */
export const DUAL_PANE_MIN_WIDTH = 1100

export function netLayout(width: number, wideMin: number): NetLayout {
  return width >= wideMin ? 'wide' : 'phone'
}

export function paneCount(width: number): 1 | 2 {
  return width >= DUAL_PANE_MIN_WIDTH ? 2 : 1
}

/** The slice of a machine this module reads. */
export interface MachineLike {
  readonly id: string
  readonly label: string
  readonly address: string
  readonly favourite?: boolean
  readonly shares: readonly { readonly id: string }[]
}

export interface PaneChoice {
  readonly hostId: string
  readonly shareId: string
}

/** The machines the second pane can show: any other one with a folder. A transfer runs between two machines. */
export function secondPaneChoices<H extends MachineLike>(
  hosts: readonly H[],
  primaryHostId: string,
): readonly H[] {
  return hosts.filter((h) => h.id !== primaryHostId && h.shares.length > 0)
}

/** What the second pane shows: the kept choice while it is still valid, else the first machine that fits. */
export function resolveSecondPane(
  choice: PaneChoice | null,
  hosts: readonly MachineLike[],
  primaryHostId: string,
): PaneChoice | null {
  const candidates = secondPaneChoices(hosts, primaryHostId)
  const host = candidates.find((h) => h.id === choice?.hostId) ?? candidates[0]
  if (host === undefined) return null
  const share = host.shares.find((s) => s.id === choice?.shareId) ?? host.shares[0]
  return share === undefined ? null : { hostId: host.id, shareId: share.id }
}

export interface MachineRow {
  readonly id: string
  readonly label: string
  readonly address: string
  readonly favourite: boolean
  /** It has a tab in this session. */
  readonly open: boolean
  readonly active: boolean
}

/** The machine list of a wide window: favourites, then open machines, then the rest; each group by name. */
export function machineRows(
  hosts: readonly MachineLike[],
  openIds: readonly string[],
  activeId: string | null,
): readonly MachineRow[] {
  const rank = (row: MachineRow): number => (row.favourite ? 0 : row.open ? 1 : 2)
  return hosts
    .map(
      (h): MachineRow => ({
        id: h.id,
        label: h.label,
        address: h.address,
        favourite: h.favourite === true,
        open: openIds.includes(h.id),
        active: h.id === activeId,
      }),
    )
    .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
}
