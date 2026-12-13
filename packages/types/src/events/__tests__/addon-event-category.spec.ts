/** `category`: the notification category an addon event kind declares (planning#1042). */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineAddonEvents, parseAddonEventKinds } from '../addon-event-kinds.js'

const base = {
  kind: 'ready',
  label: { key: 'addon:events.ready', en: 'Ready' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: { title: { type: 'string' } } },
}

describe('category on an addon event kind', () => {
  it('survives the handshake', () => {
    expect(parseAddonEventKinds([{ ...base, category: 'media' }]).kinds[0]?.category).toBe('media')
  })

  it('refuses an unknown category and accepts none', () => {
    expect(parseAddonEventKinds([{ ...base, category: 'regular' }]).kinds).toEqual([])
    expect(parseAddonEventKinds([base]).kinds[0]?.category).toBeUndefined()
  })

  it('defineAddonEvents carries it', () => {
    const events = defineAddonEvents({
      ready: {
        label: base.label,
        group: 'addons',
        payload: z.object({ title: z.string() }),
        category: 'media',
      },
    })
    expect(events.ready.declaration.category).toBe('media')
  })
})
