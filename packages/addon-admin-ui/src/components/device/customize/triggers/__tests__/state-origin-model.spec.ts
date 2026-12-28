import { describe, expect, it } from 'vitest'
import { clearVocabCatalogs, installVocabCatalog } from '../../../../../test-setup/vocab-catalog'
import {
  STATE_CAPS,
  stateOriginOf,
  stateOriginOptions,
  stateOriginText,
} from '../state-origin-model'

const DOOR = { name: 'Front door', type: 'sensor', role: null }

describe('the two-state readings a link can start from', () => {
  it('come from the vocabulary: contacts, hazards, tamper, vibration, plugs', () => {
    for (const cap of ['contact', 'smoke', 'flood', 'gas', 'carbon-monoxide', 'tamper']) {
      expect(STATE_CAPS).toContain(cap)
    }
    for (const cap of ['vibration', 'switch', 'binary', 'connectivity']) {
      expect(STATE_CAPS).toContain(cap)
    }
    // every device has these, and motion is a kind of source of its own
    for (const cap of ['device-status', 'battery', 'motion']) expect(STATE_CAPS).not.toContain(cap)
  })

  it('a device with several readings offers each of them both ways, the contact first', () => {
    const options = stateOriginOptions(['battery', 'tamper', 'contact'], DOOR, 'en')
    expect(options.map((o) => o.text)).toEqual([
      'When Front door opens',
      'When Front door closes',
      'When Front door is tampered with',
      'When the tamper alert on Front door clears',
    ])
    expect(options[1]?.origin).toEqual({ cap: 'contact', field: 'entryOpen', becomes: false })
  })

  it('says it in Italian too', () => {
    installVocabCatalog('it')
    try {
      const origin = { cap: 'contact', field: 'entryOpen', becomes: true }
      expect(stateOriginText(origin, DOOR, 'it')).toBe('Quando Front door si apre')
    } finally {
      clearVocabCatalogs()
    }
  })

  it('reads a stored source back, and nothing it has no words for', () => {
    const source = (cap: string, fieldPath: string, becomes: boolean | string) =>
      stateOriginOf({ kind: 'device-becomes', deviceId: 1, cap, fieldPath, becomes })
    expect(source('switch', 'on', false)).toEqual({ cap: 'switch', field: 'on', becomes: false })
    expect(source('switch', 'on', 'yes')).toBeNull()
    expect(source('switch', 'other', true)).toBeNull()
    expect(source('motion', 'detected', true)).toBeNull()
  })
})
