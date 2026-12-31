/** Fixes of the home page of the phone: numbers, the sentence in light, a lock's history. */
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import itWords from '../../../i18n/it.json'
import { blind, thermostat } from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOn, reading } from '../../dashboards/__fixtures__/tiles'
import { open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

/** A digit, a point, a digit: a number written the English way. */
const POINTED = /\d\.\d/

const written = (): string =>
  [
    document.body.textContent ?? '',
    ...[...document.querySelectorAll('[aria-label]')].map((one) => one.getAttribute('aria-label')),
  ].join(' | ')

describe('numbers in Italian', () => {
  it('are written with a comma on every tile, on a room card and in the sentence', async () => {
    host.language = 'it'
    const hub = servePage(
      [
        reading(1, 'temperature', 'Aria', '21.4°'),
        reading(2, 'humidity', 'Umido', '48.5%'),
        reading(3, 'power', 'Consumo', '1.2 kW'),
        {
          ...thermostat(4, 'heating'),
          thermal: { current: 19.5, target: 20.5, targetRange: null, unit: '°C' as const },
        },
        blind(5, 60),
        lampOn(6),
      ],
      [
        ...[1, 2, 3, 4, 5, 6].map(deviceWidget),
        widget('roomcard1', 'room', [], { roomId: 'room1' }),
      ],
      { w: 4, h: 2 },
    )
    hub.room = [1, 2]
    open()
    await screen.findByTestId('page-sentence', undefined, { timeout: 3_000 })
    await waitFor(() => expect(written()).toContain('21,4°'))
    await waitFor(() => expect(written()).toContain('1,2 kW'))
    expect(written()).not.toMatch(POINTED)
  })
})

describe('the sentence in the light theme', () => {
  it('writes the lights in the darker amber', async () => {
    host.mode = 'light'
    host.colors = { primary: 'primary', warningFill: 'warningFill', warning: 'warning' }
    servePage([lampOn(1)])
    open()
    const piece = await screen.findByTestId('sentence-lights', undefined, { timeout: 3_000 })
    expect(piece.getAttribute('data-style')).toContain('"color":"warningFill"')
  })
})

describe("a lock's history", () => {
  it('counts openings, never records', () => {
    for (const catalog of [en, itWords]) {
      const said = Object.entries(catalog)
        .filter(([key]) => key.startsWith('dashboardsApp.openings.'))
        .map(([, words]) => words)
        .join(' ')
      expect(said).not.toMatch(/\brecords?\b|registrazion/i)
    }
  })
})
