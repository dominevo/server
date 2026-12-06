import { describe, expect, it, vi } from 'vitest'
import {
  applyNotify,
  notifyState,
  onSaved,
  openSession,
  runManage,
} from '../rule-editor-session.js'
import type { RuleRow } from '../rules-table.js'

function row(over: Partial<RuleRow>): RuleRow {
  return {
    key: 'event:r1',
    family: 'event',
    ruleId: 'r1',
    name: 'Front door',
    kind: 'detection',
    enabled: true,
    readOnly: false,
    global: false,
    ownTargetIds: ['t1', 't2'],
    ownOptedOut: [],
    sources: [],
    cameraIds: null,
    classCount: 0,
    targetIds: [],
    lastFiredAt: undefined,
    stored: {},
    ...over,
  }
}

const EDIT = { family: 'event', ruleId: 'r1' } as const
const own = row({})
const shared = row({ readOnly: true, global: true, ownTargetIds: ['t1'] })

describe('opening the editor chooses the screen', () => {
  it('an own rule opens its family editor; a new rule has no row', () => {
    expect(openSession(EDIT, own).screen).toBe('editor')
    expect(openSession({ family: 'event', ruleId: 'new' }, undefined)).toMatchObject({
      screen: 'editor',
      row: undefined,
    })
  })
  it('a shared rule that reaches a non-admin opens the read-only screen', () => {
    expect(openSession(EDIT, shared).screen).toBe('shared')
  })
  it('a read-only rule that reaches none of the caller notifiers is still the editor (its own read-only state)', () => {
    expect(openSession(EDIT, row({ readOnly: true, ownTargetIds: [] })).screen).toBe('editor')
  })
})

describe('a reload never changes the open editor', () => {
  it('the screen and the row stay when the live row disappears', () => {
    const session = openSession(EDIT, shared)
    expect(session.screen).toBe('shared')
    // A reload that dropped the row: the switches still list the snapshot's notifiers.
    expect(notifyState(session, undefined, {})).toEqual([{ targetId: 't1', enabled: true }])
  })
  it('a reload only refreshes whether each switch is on', () => {
    const session = openSession(EDIT, own)
    const reloaded = row({ ownOptedOut: ['t2'] })
    expect(notifyState(session, reloaded, {})).toEqual([
      { targetId: 't1', enabled: true },
      { targetId: 't2', enabled: false },
    ])
  })
  it('a reload that changes the notifier list does not add or drop a switch mid-edit', () => {
    const session = openSession(EDIT, own)
    expect(notifyState(session, row({ ownTargetIds: ['t9'] }), {}).map((n) => n.targetId)).toEqual([
      't1',
      't2',
    ])
  })
  it('a held (optimistic) value wins over the live one', () => {
    const session = openSession(EDIT, own)
    expect(notifyState(session, own, { t1: false })[0]).toEqual({ targetId: 't1', enabled: false })
  })
  it('a new rule has no switches', () => {
    expect(
      notifyState(openSession({ family: 'event', ruleId: 'new' }, undefined), undefined, {}),
    ).toEqual([])
  })
})

describe('what closes the editor', () => {
  it('Save reloads the list, then closes', () => {
    const order: string[] = []
    onSaved({ onChanged: () => order.push('reload'), onClose: () => order.push('close') })
    expect(order).toEqual(['reload', 'close'])
  })
  it('a Delete or Duplicate that landed closes the editor', async () => {
    const onClose = vi.fn()
    await runManage(() => Promise.resolve(true), { onClose })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a Delete that was cancelled or refused leaves the editor open', async () => {
    const onClose = vi.fn()
    await runManage(() => Promise.resolve(false), { onClose })
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the optimistic Notify-me switch', () => {
  function hold() {
    const held: Record<string, boolean> = {}
    return {
      held,
      api: {
        hold: (id: string, v: boolean) => {
          held[id] = v
        },
        release: (id: string) => {
          delete held[id]
        },
      },
    }
  }
  it('shows the new value at once and keeps it once the hub applied it', async () => {
    const { held, api } = hold()
    const toggle = vi.fn(() => Promise.resolve(true))
    await applyNotify('t1', false, toggle, api)
    expect(toggle).toHaveBeenCalledWith('t1', false)
    expect(held).toEqual({ t1: false })
  })
  it('is put back when the hub refuses', async () => {
    const { held, api } = hold()
    await applyNotify('t1', false, () => Promise.resolve(false), api)
    expect(held).toEqual({})
  })
})
