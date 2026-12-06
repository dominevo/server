/**
 * targets-actions — what a Targets row's menu offers and does, pure. The write side is injected, so the
 * rules live here and are tested without a host: Edit exists only once the kinds are loaded, and says so when
 * the row is gone; Delete sends nothing until the person agreed; a row that is mid-write ignores a second
 * Test or Delete instead of firing it twice.
 */
import type { NcTargetInstance } from './nc-model.js'
import type { NcTestOutcome } from './nc-target-writes.js'
import type { RowMenuItem } from './RowMenu.js'
import { testOutcomeText, type TargetRow, type TargetTestTexts } from './targets-table.js'

export interface BusyGuard {
  /** Runs `run` unless this id is already running one; resolves `false` when it was skipped. */
  readonly run: (id: string, run: () => Promise<void>) => Promise<boolean>
}

export function createBusyGuard(): BusyGuard {
  const busy = new Set<string>()
  return {
    run: async (id, run) => {
      if (busy.has(id)) return false
      busy.add(id)
      try {
        await run()
      } finally {
        busy.delete(id)
      }
      return true
    },
  }
}

export interface TargetActionDeps {
  readonly kindsLoaded: boolean
  readonly instanceOf: (id: string) => NcTargetInstance | undefined
  readonly busy: BusyGuard
  readonly openEditor: (instance: NcTargetInstance) => void
  readonly test: (id: string) => Promise<NcTestOutcome>
  readonly remove: (id: string) => Promise<void>
  /** In-app confirmation naming the device. */
  readonly confirmDelete: (row: TargetRow) => Promise<boolean>
  readonly reload: () => void
  readonly notice: (title: string, message: string) => void
  readonly failedTitle: string
  readonly missingText: string
  readonly testTexts: TargetTestTexts
  readonly errorText: (err: unknown) => string
  readonly labels: {
    readonly edit: string
    readonly test: string
    readonly remove: string
  }
}

export function editTarget(row: TargetRow, d: TargetActionDeps): void {
  const instance = d.instanceOf(row.id)
  if (instance === undefined) {
    d.notice(row.name, d.missingText)
    return
  }
  d.openEditor(instance)
}

export async function testTarget(row: TargetRow, d: TargetActionDeps): Promise<void> {
  await d.busy.run(row.id, async () => {
    try {
      d.notice(row.name, testOutcomeText(await d.test(row.id), d.testTexts))
    } catch (err) {
      d.notice(d.failedTitle, d.errorText(err))
    }
  })
}

export async function deleteTarget(row: TargetRow, d: TargetActionDeps): Promise<void> {
  await d.busy.run(row.id, async () => {
    if (!(await d.confirmDelete(row))) return
    try {
      await d.remove(row.id)
      d.reload()
    } catch (err) {
      d.notice(d.failedTitle, d.errorText(err))
    }
  })
}

export function targetMenuItems(row: TargetRow, d: TargetActionDeps): readonly RowMenuItem[] {
  return [
    ...(d.kindsLoaded
      ? [
          {
            id: 'edit',
            label: d.labels.edit,
            icon: 'pencil',
            destructive: false,
            onPress: () => editTarget(row, d),
          },
        ]
      : []),
    {
      id: 'test',
      label: d.labels.test,
      icon: 'bell',
      destructive: false,
      onPress: () => void testTarget(row, d),
    },
    {
      id: 'delete',
      label: d.labels.remove,
      icon: 'trash',
      destructive: true,
      onPress: () => void deleteTarget(row, d),
    },
  ]
}
