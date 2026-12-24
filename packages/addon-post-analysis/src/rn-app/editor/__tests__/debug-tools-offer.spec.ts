/** Who is offered the Debug tools switch, read from the kind's declaration and never a vendor name. */
import { describe, expect, it } from 'vitest'
import type { TargetKind, TargetKindCaps } from '../../form/nc-wire.js'
import { NC_RULE_KIND_SPECS, ruleKindHasPictures } from '@dominevo/types/client'
import { NOTIFIER_GROUP_KIND as HUB_GROUP_KIND } from '@dominevo/types'
import { groupTargetKind } from '../../../../../system/src/builtins/core-notifier/group-descriptor.js'
import { dominevoAppTargetKind } from '../../../../../system/src/builtins/personal-devices/notify/app-target-kind.js'
import { NOTIFIER_GROUP_KIND } from '../../nc-model.js'
import { debugToolsOffer } from '../sections/debug-tools-offer.js'

const caps = (mediaTypes: readonly string[], max = 1): TargetKindCaps =>
  ({
    attachments: { mediaTypes: [...mediaTypes], mode: 'url', max },
    actions: 0,
    levels: [],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 200,
  }) as TargetKindCaps

const kind = (id: string, c: TargetKindCaps, addonId = 'x'): TargetKind => ({
  kind: id,
  label: id,
  icon: 'bell',
  addonId,
  configSchema: {},
  supportsDiscovery: false,
  caps: c,
})

const KINDS: readonly TargetKind[] = [
  kind('appish', caps(['image', 'live-grant'])),
  kind('mailish', caps(['image'], 5)),
  kind('pushish', caps(['image'], 1)),
  kind('clipish', caps(['video'], 5)),
  kind('speaker', caps([], 0)),
  kind('group', caps(['image', 'live-grant']), 'core-notifier'),
]

describe('debugToolsOffer', () => {
  it('offers the app wording to a kind that declares live-grant', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, KINDS, true)).toBe('app')
  })
  it('says SECOND picture to a kind that takes several, and IN PLACE to one that takes one', () => {
    expect(debugToolsOffer({ kind: 'mailish', addonId: 'x' }, KINDS, true)).toBe('second')
    expect(debugToolsOffer({ kind: 'pushish', addonId: 'x' }, KINDS, true)).toBe('instead')
    // Several attachments, none of them a picture: not a kind that takes two pictures.
    expect(debugToolsOffer({ kind: 'clipish', addonId: 'x' }, KINDS, true)).toBe('instead')
  })
  it('reads a group as its own offer: each member gets what its own kind can show', () => {
    expect(debugToolsOffer({ kind: 'group', addonId: 'core-notifier' }, KINDS, true)).toBe('group')
  })
  it('offers nothing for a rule that ships no picture', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, KINDS, false)).toBeUndefined()
    expect(
      debugToolsOffer({ kind: 'group', addonId: 'core-notifier' }, KINDS, false),
    ).toBeUndefined()
  })
  it('offers nothing to a kind that delivers no attachments', () => {
    expect(debugToolsOffer({ kind: 'speaker', addonId: 'x' }, KINDS, true)).toBeUndefined()
  })
  it('offers nothing while the kinds are unanswered or the kind is unknown', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, undefined, true)).toBeUndefined()
    expect(debugToolsOffer({ kind: 'ghost', addonId: 'x' }, KINDS, true)).toBeUndefined()
  })
})

describe('against the real declarations', () => {
  it("reads the hub's group descriptor as a group", () => {
    const group = groupTargetKind()
    expect(debugToolsOffer(group, [group], true)).toBe('group')
  })
  it("reads the app notifier's own descriptor as the app", () => {
    const app = dominevoAppTargetKind('personal-devices')
    expect(app.caps.attachments.mediaTypes).toContain('live-grant')
    expect(debugToolsOffer(app, [app], true)).toBe('app')
  })
  it("keeps the app bundle's group kind constant equal to the hub's", () => {
    expect(NOTIFIER_GROUP_KIND).toBe(HUB_GROUP_KIND)
  })
})

describe('which rule kinds ship a picture the switch can redraw', () => {
  it('is decided for every real kind: only the camera kinds and the alarm', () => {
    const offered = NC_RULE_KIND_SPECS.filter(ruleKindHasPictures).map((spec) => spec.kind)
    const withheld = NC_RULE_KIND_SPECS.filter((spec) => !ruleKindHasPictures(spec)).map(
      (spec) => spec.kind,
    )
    expect(withheld).toEqual(['device-events', 'system', 'mixed'])
    expect(offered).toContain('alarm')
    expect(offered).toHaveLength(NC_RULE_KIND_SPECS.length - 3)
  })
  it('offers the switch for an alarm rule', () => {
    const alarm = NC_RULE_KIND_SPECS.find((spec) => spec.kind === 'alarm')
    expect(alarm).toBeDefined()
    expect(alarm !== undefined && ruleKindHasPictures(alarm)).toBe(true)
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, KINDS, true)).toBe('app')
  })
})
