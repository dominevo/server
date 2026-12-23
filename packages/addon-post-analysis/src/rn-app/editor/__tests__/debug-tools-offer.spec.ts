/** Who is offered the Debug tools switch, read from the kind's declaration and never a vendor name. */
import { describe, expect, it } from 'vitest'
import type { TargetKind, TargetKindCaps } from '../../form/nc-wire.js'
import { debugToolsOffer } from '../sections/debug-tools-offer.js'

const caps = (mediaTypes: readonly string[], max = 1): TargetKindCaps => ({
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
  kind('mailish', caps(['image'])),
  kind('speaker', caps([], 0)),
  kind('group', caps(['image', 'live-grant']), 'core-notifier'),
]

describe('debugToolsOffer', () => {
  it('offers the app wording to a kind that declares live-grant', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, KINDS, true)).toBe('app')
  })
  it('offers the other wording to a kind with pictures but no live-grant', () => {
    expect(debugToolsOffer({ kind: 'mailish', addonId: 'x' }, KINDS, true)).toBe('other')
  })
  it('reads a group as its own offer: one drawn picture, the review set for its app members', () => {
    expect(debugToolsOffer({ kind: 'group', addonId: 'core-notifier' }, KINDS, true)).toBe('group')
  })
  it('offers nothing for a rule kind whose subject owns no frame', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, KINDS, false)).toBeUndefined()
    expect(debugToolsOffer({ kind: 'group', addonId: 'core-notifier' }, KINDS, false)).toBeUndefined()
  })
  it('offers nothing to a kind that delivers no attachments', () => {
    expect(debugToolsOffer({ kind: 'speaker', addonId: 'x' }, KINDS, true)).toBeUndefined()
  })
  it('offers nothing while the kinds are unanswered or the kind is unknown', () => {
    expect(debugToolsOffer({ kind: 'appish', addonId: 'x' }, undefined, true)).toBeUndefined()
    expect(debugToolsOffer({ kind: 'ghost', addonId: 'x' }, KINDS, true)).toBeUndefined()
  })
})
