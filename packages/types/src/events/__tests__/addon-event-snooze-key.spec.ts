/** `snoozeKey`: the payload property that names the subject of an addon event (planning#907). */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  AddonEventDeclarationError,
  defineAddonEvents,
  parseAddonEventKinds,
} from '../addon-event-kinds.js'

const base = {
  kind: 'new-episode',
  label: { key: 'addon:events.new-episode', en: 'New episode' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: { series: { type: 'string' } } },
}

describe('snoozeKey on an addon event kind', () => {
  it('survives the handshake when it names a declared payload property', () => {
    const parsed = parseAddonEventKinds([{ ...base, snoozeKey: 'series' }])
    expect(parsed.kinds[0]?.snoozeKey).toBe('series')
  })

  it('refuses a kind whose snoozeKey is not a declared property', () => {
    const parsed = parseAddonEventKinds([{ ...base, snoozeKey: 'show' }])
    expect(parsed.kinds).toEqual([])
    expect(parsed.refused[0]).toContain('snoozeKey "show"')
  })

  it('is optional: a kind without one is accepted as before', () => {
    expect(parseAddonEventKinds([base]).kinds[0]?.snoozeKey).toBeUndefined()
  })

  it('defineAddonEvents carries it and throws on an undeclared one', () => {
    const ok = defineAddonEvents({
      'new-episode': {
        label: base.label,
        group: 'addons',
        payload: z.object({ series: z.string() }),
        snoozeKey: 'series',
      },
    })
    expect(ok['new-episode'].declaration.snoozeKey).toBe('series')
    expect(() =>
      defineAddonEvents({
        'new-episode': {
          label: base.label,
          group: 'addons',
          payload: z.object({ series: z.string() }),
          snoozeKey: 'nope',
        },
      }),
    ).toThrow(AddonEventDeclarationError)
  })
})
