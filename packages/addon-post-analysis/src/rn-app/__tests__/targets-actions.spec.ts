import { describe, expect, it, vi } from 'vitest'
import type { NcTargetInstance } from '../nc-model.js'
import {
  createBusyGuard,
  deleteTarget,
  editTarget,
  targetMenuItems,
  testTarget,
  type TargetActionDeps,
} from '../targets-actions.js'
import type { TargetRow } from '../targets-table.js'

const ROW: TargetRow = {
  key: 't1',
  id: 't1',
  name: 'Phone',
  kind: 'push',
  kindLabel: 'Push',
  switchable: true,
  enabled: true,
}
const INSTANCE: NcTargetInstance = { id: 't1', name: 'Phone', kind: 'push', formValues: {} }

function deps(over: Partial<TargetActionDeps> = {}) {
  const calls = {
    remove: vi.fn(() => Promise.resolve()),
    test: vi.fn(() => Promise.resolve({ kind: 'ok' } as const)),
    reload: vi.fn(),
    notice: vi.fn(),
    openEditor: vi.fn(),
    confirmDelete: vi.fn(() => Promise.resolve(true)),
  }
  const d: TargetActionDeps = {
    kindsLoaded: true,
    instanceOf: () => INSTANCE,
    busy: createBusyGuard(),
    openEditor: calls.openEditor,
    test: calls.test,
    remove: calls.remove,
    confirmDelete: calls.confirmDelete,
    reload: calls.reload,
    notice: calls.notice,
    failedTitle: 'Failed',
    missingText: 'Gone',
    testTexts: {
      ok: 'OK',
      unavailable: 'N/A',
      failed: { refused: 'Bad', 'timed-out': 'Bad', 'not-delivered': 'Bad' },
    },
    errorText: String,
    labels: { edit: 'Edit', test: 'Test', remove: 'Delete' },
    ...over,
  }
  return { d, calls }
}

describe('targets actions', () => {
  it('deletes only after the person confirmed', async () => {
    const yes = deps()
    await deleteTarget(ROW, yes.d)
    expect(yes.calls.remove).toHaveBeenCalledWith('t1')
    expect(yes.calls.reload).toHaveBeenCalledTimes(1)

    const no = deps({ confirmDelete: () => Promise.resolve(false) })
    await deleteTarget(ROW, no.d)
    expect(no.calls.remove).not.toHaveBeenCalled()
    expect(no.calls.reload).not.toHaveBeenCalled()
  })

  it('offers Edit only once the kinds are loaded', () => {
    const ids = (kindsLoaded: boolean) =>
      targetMenuItems(ROW, deps({ kindsLoaded }).d).map((i) => i.id)
    expect(ids(true)).toContain('edit')
    expect(ids(false)).not.toContain('edit')
  })

  it('marks only Delete destructive', () => {
    const items = targetMenuItems(ROW, deps().d)
    expect(items.filter((i) => i.destructive === true).map((i) => i.id)).toEqual(['delete'])
  })

  it('says so when Edit finds no instance, and opens no editor', () => {
    const h = deps({ instanceOf: () => undefined })
    editTarget(ROW, h.d)
    expect(h.calls.openEditor).not.toHaveBeenCalled()
    expect(h.calls.notice).toHaveBeenCalledWith('Phone', 'Gone')
  })

  it('opens the editor on the instance when it exists', () => {
    const h = deps()
    editTarget(ROW, h.d)
    expect(h.calls.openEditor).toHaveBeenCalledWith(INSTANCE)
  })

  it('ignores a second Test while the first is in flight', async () => {
    let release: () => void = () => undefined
    const h = deps({
      test: () =>
        new Promise((resolve) => {
          release = () => resolve({ kind: 'ok' })
        }),
    })
    const first = testTarget(ROW, h.d)
    await testTarget(ROW, h.d)
    expect(h.calls.notice).not.toHaveBeenCalled()
    release()
    await first
    expect(h.calls.notice).toHaveBeenCalledTimes(1)
  })

  it('ignores a second Delete while the first awaits its confirmation', async () => {
    let answer: (yes: boolean) => void = () => undefined
    const h = deps({
      confirmDelete: () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    })
    const first = deleteTarget(ROW, h.d)
    await deleteTarget(ROW, h.d)
    answer(true)
    await first
    expect(h.calls.remove).toHaveBeenCalledTimes(1)
  })
})
