/**
 * Who operated the lock, as an automation trigger (planning#1234 P4): the `principal` filter of
 * a `device-becomes` leaf, the bounded read of a lock operation that lands after its edge, the
 * variables the run sees, and the generated block that wires them.
 */
import { describe, expect, it } from 'vitest'
import { NcRuleInputSchema } from '../../capabilities/notification-rules.cap.js'
import { collectMirrorSources, ConditionMirror, evaluateConditionTree } from '../condition-eval.js'
import { generateAutomationBlock } from '../codegen.js'
import {
  AWAIT_LOCK_PRINCIPAL_BOUND_MS,
  awaitLockPrincipal,
  lockPrincipalPasses,
  lockPrincipalVarsOf,
} from '../lock-principal.js'
import type { LegacyCondition } from '../legacy-recipe.js'
import type { AutomationRecipe } from '../recipe.js'
import { triggerVariablesOf } from '../trigger-variables.js'
import { AutomationWhenSchema } from '../when.js'

const AT = 1_700_000_000_000
const alice = {
  kind: 'lock-user',
  userRef: '3',
  name: 'Alice',
  method: 'pin',
  source: 'matter',
} as const
const bob = {
  kind: 'lock-user',
  userRef: '4',
  name: 'Bob',
  method: 'rfid',
  source: 'matter',
} as const
const op = (principal: typeof alice | typeof bob, at: number) => ({
  operation: 'unlock',
  at,
  principal,
})

const leaf = (extra: Record<string, unknown>) => ({
  kind: 'device-becomes',
  deviceId: 9,
  cap: 'lock-control',
  fieldPath: 'state',
  becomes: 'unlocked',
  ...extra,
})

describe('the principal filter of a device-becomes leaf', () => {
  it('is accepted on a lock-control leaf', () => {
    expect(
      AutomationWhenSchema.safeParse(leaf({ principal: { users: [{ name: 'Alice' }] } })).success,
    ).toBe(true)
    expect(AutomationWhenSchema.safeParse(leaf({ principal: { methods: ['pin'] } })).success).toBe(
      true,
    )
  })

  it('is refused on a device that is not a lock, when empty, and with a hold', () => {
    const principal = { users: [{ name: 'Alice' }] }
    expect(AutomationWhenSchema.safeParse(leaf({ cap: 'switch', principal })).success).toBe(false)
    expect(AutomationWhenSchema.safeParse(leaf({ principal: {} })).success).toBe(false)
    expect(
      AutomationWhenSchema.safeParse(leaf({ principal, for: { ms: 5000, mode: 'held' } })).success,
    ).toBe(false)
  })
})

describe('a principal filter that can never be satisfied', () => {
  it('refuses empty lists and a field other than the lock state', () => {
    for (const principal of [{ users: [] }, { methods: [] }, { users: [], methods: ['pin'] }]) {
      expect(AutomationWhenSchema.safeParse(leaf({ principal })).success).toBe(false)
    }
    expect(
      AutomationWhenSchema.safeParse(
        leaf({ fieldPath: 'lastOperation.at', becomes: 5, principal: { methods: ['pin'] } }),
      ).success,
    ).toBe(false)
  })

  it('a notification rule refuses empty lockUsers / lockMethods', () => {
    const rule = (conditions: Record<string, unknown>) =>
      NcRuleInputSchema.safeParse({
        name: 'Door',
        delivery: 'device-event',
        targets: [{ targetId: 't' }],
        conditions: { sensorKinds: ['lock'], ...conditions },
      }).success
    expect(rule({ lockUsers: [] })).toBe(false)
    expect(rule({ lockMethods: [] })).toBe(false)
    expect(rule({ lockUsers: [{ name: 'Alice' }], lockMethods: ['pin'] })).toBe(true)
  })
})

describe('awaitLockPrincipal', () => {
  function ports(slices: (readIndex: number) => Record<string, unknown> | null) {
    let clock = 0
    let reads = 0
    return {
      reads: () => reads,
      ports: {
        readSlice: async () => slices(++reads),
        sleep: async (ms: number) => {
          clock += ms
        },
        now: () => clock,
      },
    }
  }
  const stale = { state: 'unlocked', lastOperation: op(alice, AT - 60_000) }

  it('adopts the operation that lands after the edge', async () => {
    const h = ports((n) =>
      n < 3 ? stale : { state: 'unlocked', lastOperation: op(bob, AT + 300) },
    )
    expect(await awaitLockPrincipal(h.ports, AT)).toEqual(bob)
  })

  it('gives up at the bound with nobody named', async () => {
    const h = ports(() => stale)
    expect(await awaitLockPrincipal(h.ports, AT)).toBeNull()
    expect(h.reads()).toBeLessThanOrEqual(AWAIT_LOCK_PRINCIPAL_BOUND_MS / 100 + 1)
  })

  it('does not wait for a lock that reports no operation, or a failed read', async () => {
    const none = ports(() => ({ state: 'unlocked' }))
    expect(await awaitLockPrincipal(none.ports, AT)).toBeNull()
    expect(none.reads()).toBe(1)
  })
})

describe('lockPrincipalPasses', () => {
  it('fails closed for a user filter when nobody was named, reads nobody as unknown for methods', () => {
    expect(lockPrincipalPasses({ users: [{ name: 'alice' }] }, 9, alice)).toBe(true)
    expect(lockPrincipalPasses({ users: [{ name: 'alice' }] }, 9, bob)).toBe(false)
    expect(lockPrincipalPasses({ users: [{ name: 'alice' }] }, 9, null)).toBe(false)
    expect(lockPrincipalPasses({ methods: ['unknown'] }, 9, null)).toBe(true)
    expect(lockPrincipalPasses({ users: [{ name: 'alice' }], methods: ['rfid'] }, 9, alice)).toBe(
      false,
    )
  })
})

describe('the variables the run sees', () => {
  it('are named in the trigger variable list and empty when nobody was named', () => {
    const names = triggerVariablesOf(AutomationWhenSchema.parse(leaf({}))).map((v) => v.name)
    expect(names).toEqual(
      expect.arrayContaining(['principalName', 'principalMethod', 'principalUserRef']),
    )
    expect(lockPrincipalVarsOf(alice)).toEqual({
      principalName: 'Alice',
      principalMethod: 'pin',
      principalUserRef: '3',
    })
    expect(lockPrincipalVarsOf(null)).toEqual({
      principalName: '',
      principalMethod: '',
      principalUserRef: '',
    })
  })
})

describe('the generated block', () => {
  const recipeWith = (extra: Record<string, unknown>): AutomationRecipe => ({
    when: AutomationWhenSchema.parse(leaf(extra)),
    actions: [{ kind: 'wait', seconds: 1 }],
  })

  it('reads the principal only for a leaf that carries the filter', () => {
    const withFilter = generateAutomationBlock({
      name: 'Door',
      recipe: recipeWith({ principal: { users: [{ name: 'Alice' }] } }),
    })
    const without = generateAutomationBlock({ name: 'Door', recipe: recipeWith({}) })
    expect(withFilter).toContain('await awaitLockPrincipal(')
    expect(withFilter).toContain('lockPrincipalPasses(')
    expect(without).not.toContain('await awaitLockPrincipal(')
    // a rejected read or run is caught and logged on the device, never left floating
    expect(withFilter).toContain('})().catch((error) => {')
    expect(withFilter).toContain('lock trigger failed')
  })
})

describe('device-is on the lock user', () => {
  it('reads the nested path lastOperation.principal.name off the slice', () => {
    const cond: LegacyCondition = {
      kind: 'condition',
      deviceId: 9,
      cap: 'lock-control',
      fieldPath: 'lastOperation.principal.name',
      operator: 'eq',
      value: 'Alice',
    }
    const mirror = new ConditionMirror(collectMirrorSources(cond))
    mirror.apply(9, 'lock-control', { state: 'unlocked', lastOperation: op(alice, AT) })
    expect(evaluateConditionTree(cond, mirror, 0).pass).toBe(true)
    mirror.apply(9, 'lock-control', { state: 'unlocked', lastOperation: op(bob, AT) })
    expect(evaluateConditionTree(cond, mirror, 0).pass).toBe(false)
  })
})
