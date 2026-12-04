import { describe, expect, it } from 'vitest'
import {
  appendHistory,
  buildCreateInput,
  canOfferGlobal,
  HISTORY_PAGE_SIZE,
  historyHasMore,
  historyTone,
  nextHistoryCursor,
  toggleClass,
  type NcHistoryEntry,
  buildSnoozeInput,
  buildUpdateInput,
  cameraOptions,
  classOptions,
  draftBlock,
  draftFromRule,
  EMPTY_DRAFT,
  filterRules,
  isDraftDirty,
  isOptedOut,
  isSnoozeActive,
  isSnoozeComplete,
  NcViewerRuleSchema,
  ownTargets,
  remainingLabel,
  roleOf,
  sectionsFor,
  sortRules,
  sortSnoozes,
  toggled,
  type NcSnooze,
  type NcViewerRule,
} from '../nc-model.js'

function rule(over: Partial<NcViewerRule> & { id: string }): NcViewerRule {
  return NcViewerRuleSchema.parse({
    name: over.id,
    enabled: true,
    delivery: 'immediate',
    conditions: {},
    targets: [],
    createdBy: 'u1',
    createdAt: 1,
    updatedAt: 1,
    readOnly: false,
    ...over,
  })
}

function snooze(over: Partial<NcSnooze> & { id: string }): NcSnooze {
  return {
    userId: 'u1',
    scope: 'all',
    startedAt: 1000,
    expiresAt: 61_000,
    global: false,
    summary: true,
    ...over,
  }
}

describe('sections by role', () => {
  it('shows a user the user sections and keeps the order', () => {
    expect(sectionsFor('user').map((s) => s.id)).toEqual(['rules', 'history', 'snooze', 'targets'])
  })
  it('lets an admin see at least what a user sees', () => {
    const admin = sectionsFor('admin').map((s) => s.id)
    for (const s of sectionsFor('user')) expect(admin).toContain(s.id)
  })
  it('derives the role from the hub answer', () => {
    expect(roleOf({ id: 'a', username: 'a', isAdmin: true })).toBe('admin')
    expect(roleOf({ id: 'a', username: 'a' })).toBe('user')
  })
})

describe('the rule list', () => {
  const rules = [
    rule({ id: 'b', name: 'Backyard' }),
    rule({ id: 'a', name: 'Alpha', enabled: false }),
    rule({ id: 'g', name: 'Global', readOnly: true }),
  ]
  it('filters by ownership and by name', () => {
    expect(filterRules(rules, 'mine', '').map((r) => r.id)).toEqual(['b', 'a'])
    expect(filterRules(rules, 'shared', '').map((r) => r.id)).toEqual(['g'])
    expect(filterRules(rules, 'all', 'yard').map((r) => r.id)).toEqual(['b'])
  })
  it('sorts enabled first then by name, without touching the input', () => {
    expect(sortRules(rules).map((r) => r.id)).toEqual(['b', 'g', 'a'])
    expect(rules.map((r) => r.id)).toEqual(['b', 'a', 'g'])
  })
  it('reads the per-target opt-out', () => {
    const r = rule({ id: 'x', disabledTargetIds: ['t1'] })
    expect(isOptedOut(r, 't1')).toBe(true)
    expect(isOptedOut(r, 't2')).toBe(false)
  })
})

describe('the personal-rule draft', () => {
  const stored = rule({
    id: 'r1',
    name: 'Door',
    conditions: { devices: [7], classes: ['person'] },
    targets: [{ targetId: 'mine' }, { targetId: 'admins-pager' }],
  })
  it('starts from the stored rule and is clean until something changes', () => {
    const saved = draftFromRule(stored, ['mine'])
    expect(saved.targetIds).toEqual(['mine'])
    expect(isDraftDirty(saved, saved)).toBe(false)
    expect(isDraftDirty({ ...saved, classes: [] }, saved)).toBe(true)
    expect(isDraftDirty({ ...saved, devices: [7, 8] }, saved)).toBe(true)
  })
  it('refuses a nameless rule and a rule nobody receives, unless others still receive it', () => {
    expect(draftBlock({ ...EMPTY_DRAFT, targetIds: ['t'] }, false)).toBe('name')
    expect(draftBlock({ ...EMPTY_DRAFT, name: 'x' }, false)).toBe('targets')
    expect(draftBlock({ ...EMPTY_DRAFT, name: 'x' }, true)).toBeNull()
  })
  it('omits an empty camera or class list on create (absent = all)', () => {
    const input = buildCreateInput({ ...EMPTY_DRAFT, name: ' Door ', targetIds: ['mine'] })
    expect(input.rule.name).toBe('Door')
    expect(input.rule.conditions).toEqual({})
    expect(input.rule.targets).toEqual([{ targetId: 'mine' }])
    const scoped = buildCreateInput({
      ...EMPTY_DRAFT,
      name: 'x',
      devices: [7],
      classes: ['cat'],
      targetIds: ['mine'],
    })
    expect(scoped.rule.conditions).toEqual({ devices: [7], classes: ['cat'] })
  })
  it("keeps targets that are not the person's own and the other conditions on update", () => {
    const withExtra = rule({
      id: 'r2',
      conditions: { devices: [7], minConfidence: 0.6 },
      targets: [{ targetId: 'mine' }, { targetId: 'admins-pager' }],
    })
    const draft = {
      ...draftFromRule(withExtra, ['mine', 'phone2']),
      targetIds: ['phone2'],
      devices: [],
    }
    const out = buildUpdateInput(withExtra, draft, ['mine', 'phone2'])
    expect(out.patch.targets.map((t) => t.targetId).sort()).toEqual(['admins-pager', 'phone2'])
    expect(out.patch.conditions).toEqual({ minConfidence: 0.6 })
    expect(out.ruleId).toBe('r2')
  })
  it('toggles a value in and out without mutating', () => {
    const a = [1, 2] as const
    expect(toggled(a, 3)).toEqual([1, 2, 3])
    expect(toggled(a, 1)).toEqual([2])
    expect(a).toEqual([1, 2])
  })
})

describe('choices', () => {
  it('lists detection classes once, from the served taxonomy only', () => {
    expect(classOptions(undefined)).toEqual([])
    const entry = (kind: string) => ({ kind, label: kind.toUpperCase(), parentKind: null })
    expect(
      classOptions({
        videoClasses: [entry('person'), entry('person'), entry('car')],
        audioKinds: [],
        labels: [],
      }),
    ).toEqual([
      { value: 'person', label: 'PERSON' },
      { value: 'car', label: 'CAR' },
    ])
  })
  it('keeps cameras only: a hub that ignored the filter answers every device', () => {
    expect(
      cameraOptions([
        { id: 2, name: 'Zed', isCamera: true },
        { id: 1, name: 'Plug' },
        { id: 3, name: 'Alpha', isCamera: true },
      ]),
    ).toEqual([
      { value: 3, label: 'Alpha' },
      { value: 2, label: 'Zed' },
    ])
  })
})

describe('snoozes', () => {
  it('is active only between start (inclusive) and expiry (exclusive)', () => {
    const s = snooze({ id: 's' })
    expect(isSnoozeActive(s, 999)).toBe(false)
    expect(isSnoozeActive(s, 1000)).toBe(true)
    expect(isSnoozeActive(s, 61_000)).toBe(false)
  })
  it('lists active windows first then the most recent, and does not mutate', () => {
    const list = [
      snooze({ id: 'old', startedAt: 1, expiresAt: 2 }),
      snooze({ id: 'live', startedAt: 10, expiresAt: 999_999 }),
      snooze({ id: 'newer', startedAt: 5, expiresAt: 6 }),
    ]
    expect(sortSnoozes(list, 100).map((s) => s.id)).toEqual(['live', 'newer', 'old'])
    expect(list.map((s) => s.id)).toEqual(['old', 'live', 'newer'])
  })
  it('says what is left in the coarsest honest unit, and never goes negative', () => {
    const s = snooze({ id: 's', expiresAt: 100 * 60_000 })
    expect(remainingLabel(s, 0)).toEqual({
      key: 'app.snooze.hoursMinutes',
      vars: { hours: 1, minutes: 40 },
    })
    expect(remainingLabel(s, 40 * 60_000)).toEqual({ key: 'app.snooze.hours', vars: { hours: 1 } })
    expect(remainingLabel(s, 96 * 60_000)).toEqual({
      key: 'app.snooze.minutes',
      vars: { minutes: 4 },
    })
    expect(remainingLabel(s, 200 * 60_000)).toEqual({ key: 'app.snooze.ended', vars: {} })
  })
  it('refuses a scoped window with nothing to scope to, and drops the id of another scope', () => {
    expect(
      isSnoozeComplete({ scope: 'rule', ruleId: null, deviceId: 3, durationMinutes: 10 }),
    ).toBe(false)
    expect(
      isSnoozeComplete({ scope: 'device', ruleId: 'r', deviceId: null, durationMinutes: 10 }),
    ).toBe(false)
    expect(
      isSnoozeComplete({ scope: 'all', ruleId: null, deviceId: null, durationMinutes: 10 }),
    ).toBe(true)
    expect(
      buildSnoozeInput({ scope: 'all', ruleId: 'r', deviceId: 3, durationMinutes: 30 }),
    ).toEqual({
      snooze: { scope: 'all', durationMinutes: 30 },
    })
    expect(
      buildSnoozeInput({ scope: 'device', ruleId: 'r', deviceId: 3, durationMinutes: 10 }).snooze,
    ).toEqual({
      scope: 'device',
      deviceId: 3,
      durationMinutes: 10,
    })
  })
})

describe('notifier rows', () => {
  it("counts a row as the person's only when its owner key names them", () => {
    const row = (id: string, owner: unknown) => ({
      id,
      name: id,
      kind: 'push',
      formValues: { ownerUserId: owner },
    })
    expect(
      ownTargets([row('a', 'u1'), row('b', 'u2'), row('c', undefined)], 'u1').map((r) => r.id),
    ).toEqual(['a'])
  })
})

describe('history paging', () => {
  const row = (id: string, createdAt: number): NcHistoryEntry => ({
    id,
    ruleId: 'r',
    ruleName: 'R',
    delivery: 'immediate',
    targetId: 't',
    deviceId: 1,
    recordKind: 'object-event',
    recordId: id,
    status: 'sent',
    attempts: 1,
    createdAt,
    updatedAt: createdAt,
    subject: { className: 'person', zones: [], timestamp: createdAt },
  })
  it('the cursor is just older than the oldest row held', () => {
    expect(nextHistoryCursor([row('a', 50), row('b', 20), row('c', 30)])).toBe(19)
    expect(nextHistoryCursor([])).toBeUndefined()
  })
  it('appending a page never repeats a row', () => {
    const held = [row('a', 50)]
    expect(appendHistory(held, [row('a', 50), row('b', 40)]).map((e) => e.id)).toEqual(['a', 'b'])
  })
  it('only a full page may have more', () => {
    expect(
      historyHasMore(Array.from({ length: HISTORY_PAGE_SIZE }, (_v, i) => row(`x${i}`, i))),
    ).toBe(true)
    expect(historyHasMore([row('a', 1)])).toBe(false)
  })
  it('tones the status', () => {
    expect([historyTone('sent'), historyTone('dead'), historyTone('pending')]).toEqual([
      'success',
      'danger',
      'warning',
    ])
  })
})

describe('snooze global and classes', () => {
  it('offers global to an admin, or on a rule that allows it', () => {
    expect(canOfferGlobal({ scope: 'device', ruleAllowsGlobal: false, isAdmin: true })).toBe(true)
    expect(canOfferGlobal({ scope: 'rule', ruleAllowsGlobal: true, isAdmin: false })).toBe(true)
    expect(canOfferGlobal({ scope: 'rule', ruleAllowsGlobal: false, isAdmin: false })).toBe(false)
    expect(canOfferGlobal({ scope: 'all', ruleAllowsGlobal: true, isAdmin: false })).toBe(false)
  })
  it('sends global and classes only when chosen', () => {
    const base = { scope: 'all' as const, ruleId: null, deviceId: null, durationMinutes: 10 }
    expect(buildSnoozeInput(base).snooze).toEqual({ scope: 'all', durationMinutes: 10 })
    expect(buildSnoozeInput({ ...base, global: true, classes: ['cat'] }).snooze).toEqual({
      scope: 'all',
      durationMinutes: 10,
      global: true,
      classes: ['cat'],
    })
    expect(buildSnoozeInput({ ...base, classes: [] }).snooze).not.toHaveProperty('classes')
  })
  it('toggles a class', () => {
    expect(toggleClass(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleClass(['a', 'b'], 'a')).toEqual(['b'])
  })
})
