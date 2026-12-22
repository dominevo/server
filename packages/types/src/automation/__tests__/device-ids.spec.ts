import { describe, expect, it } from 'vitest'
import {
  deviceIdsNamedIn,
  namesDeviceId,
  removeDeviceFromSteps,
  repointDeviceIds,
} from '../device-ids.js'
import { LEAF_DEVICE_ID_FIELD } from '../when.js'

const FROM = 11
const TO = 22

describe('repointDeviceIds — every place an automation-shaped value names a device by number', () => {
  it('rewrites a devices target (deduplicated) and a notification button', () => {
    const out = repointDeviceIds(
      [
        { kind: 'command', target: { kind: 'devices', ids: [FROM, TO, 7] }, actionId: 'a.b' },
        { kind: 'notify', buttons: [{ label: 'x', deviceId: FROM, actionId: 'a.b' }] },
      ],
      FROM,
      TO,
    )
    expect(out.changed).toBe(true)
    expect(out.value).toEqual([
      { kind: 'command', target: { kind: 'devices', ids: [TO, 7] }, actionId: 'a.b' },
      { kind: 'notify', buttons: [{ label: 'x', deviceId: TO, actionId: 'a.b' }] },
    ])
  })

  it('reads every leaf kind through its own device field, nested in all / any / not', () => {
    const leaves: Record<string, unknown>[] = Object.entries(LEAF_DEVICE_ID_FIELD).flatMap<
      Record<string, unknown>
    >(([kind, field]) =>
      field === 'deviceId'
        ? [{ kind, deviceId: FROM }]
        : field === 'deviceIds'
          ? [{ kind, deviceIds: [FROM, 5] }]
          : [],
    )
    expect(leaves.length).toBeGreaterThan(5)
    const tree = {
      kind: 'all',
      children: [{ kind: 'not', child: { kind: 'any', children: leaves } }],
    }
    const out = repointDeviceIds(tree, FROM, TO)
    expect(out.changed).toBe(true)
    expect(JSON.stringify(out.value)).not.toContain(`"${'deviceId'}":${FROM}`)
    expect(namesDeviceId(out.value, FROM)).toBe(false)
    expect(namesDeviceId(out.value, TO)).toBe(true)
    for (const leaf of leaves) {
      expect(namesDeviceId(leaf, FROM)).toBe(true)
    }
  })

  it('does not take an unrelated number for a device', () => {
    const value = {
      kind: 'device-is',
      deviceId: 3,
      cap: 'cover',
      fieldPath: 'position',
      operator: 'gt',
      value: FROM,
      debounceMs: FROM,
      kinds: [FROM],
    }
    const out = repointDeviceIds(value, FROM, TO)
    expect(out.changed).toBe(false)
    expect(deviceIdsNamedIn(value)).toEqual([3])
  })

  it('an expression leaf names devices by stable identity, never by number', () => {
    const leaf = {
      kind: 'expression',
      expr: 'a > 1',
      bindings: { a: { kind: 'global', sourceStableId: 's', cap: 'c', fieldPath: 'f' } },
    }
    expect(repointDeviceIds(leaf, FROM, TO).changed).toBe(false)
  })
})

describe('removeDeviceFromSteps — a deleted device leaves the command targets that name it', () => {
  const cmd = (ids: number[], extra: Record<string, unknown> = {}) => ({
    kind: 'command',
    target: { kind: 'devices', ids },
    actionId: 'cover.open',
    ...extra,
  })

  it('narrows a target with other devices, removes a step left with none, and counts both', () => {
    const out = removeDeviceFromSteps([cmd([FROM, 3]), cmd([FROM]), cmd([4])], FROM)
    expect(out.value).toEqual([cmd([3]), cmd([4])])
    expect(out).toMatchObject({ narrowed: 1, removedSteps: 1, keptSteps: 0 })
  })

  it('reaches a nested list: a parallel body, a choose branch and an else', () => {
    const tree = [
      { kind: 'parallel', steps: [cmd([FROM]), cmd([5])] },
      { kind: 'choose', branches: [{ steps: [cmd([FROM, 6])] }], else: [cmd([FROM])] },
    ]
    const out = removeDeviceFromSteps(tree, FROM)
    expect(out.value).toEqual([
      { kind: 'parallel', steps: [cmd([5])] },
      { kind: 'choose', branches: [{ steps: [cmd([6])] }], else: [] },
    ])
  })

  it('keeps a step whose else still acts, and a leaf is never touched', () => {
    const guarded = cmd([FROM], { if: { kind: 'device-is', deviceId: FROM }, else: [cmd([9])] })
    const out = removeDeviceFromSteps([guarded], FROM)
    expect(out.value).toEqual([guarded])
    expect(out).toMatchObject({ removedSteps: 0, keptSteps: 1 })
    expect(namesDeviceId(out.value, FROM)).toBe(true)
  })
})

describe('a notify step names a phone through its app target (planning#1301)', () => {
  const to = (id: number): string => `dominevo-app-${id}`
  const notify = (id: number | string, body = 'hi') => ({
    kind: 'notify',
    targetId: typeof id === 'number' ? to(id) : id,
    body,
  })

  it('moves the target, at any depth, and reads the phone as named', () => {
    const steps = [
      { kind: 'if', then: [notify(FROM)], else: [{ kind: 'if', then: [notify(FROM)] }] },
    ]
    expect(namesDeviceId(steps, FROM)).toBe(true)
    const out = repointDeviceIds(steps, FROM, TO)
    expect(out.changed).toBe(true)
    expect(JSON.stringify(out.value)).not.toContain(to(FROM))
    expect(JSON.stringify(out.value).split(to(TO)).length - 1).toBe(2)
    expect(namesDeviceId(out.value, FROM)).toBe(false)
  })

  it('leaves a target that is not an app target alone', () => {
    const steps = [notify('email-1'), notify('dominevo-app-x'), notify('dominevo-app-')]
    expect(repointDeviceIds(steps, FROM, TO).changed).toBe(false)
    expect(deviceIdsNamedIn(steps)).toEqual([])
  })

  it('a list that names both phones keeps one identical notification', () => {
    const out = repointDeviceIds([notify(FROM), notify(TO)], FROM, TO)
    expect(out.value).toEqual([notify(TO)])
  })

  it('a list that names both phones keeps a notification that says something else', () => {
    const out = repointDeviceIds([notify(FROM, 'a'), notify(TO, 'b')], FROM, TO)
    expect(out.value).toEqual([notify(TO, 'a'), notify(TO, 'b')])
  })

  it('does not collapse two identical notifications that never named the duplicate', () => {
    const out = repointDeviceIds([notify(TO), notify(TO), notify(FROM, 'x')], FROM, TO)
    expect(out.value).toEqual([notify(TO), notify(TO), notify(TO, 'x')])
  })
})
