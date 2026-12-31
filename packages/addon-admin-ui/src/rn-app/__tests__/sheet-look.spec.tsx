// @vitest-environment jsdom
/** What the sheet writes and draws: numbers as the language has them, colours as dots. */
import type { DeviceDetail } from '@dominevo/types'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailOf, lampDetail } from '../../dashboards/__fixtures__/details'
import { text } from '../../dashboards/__fixtures__/tiles'
import { answers, button, ok, open, pause } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

const press = (id: string, label: string) =>
  ({
    kind: 'action',
    id,
    label: text(label),
    icon: 'sun',
    emphasis: 'normal',
    confirm: null,
  }) as const

function serve(detail: DeviceDetail): void {
  servePage([detail.tile])
  host.answers.set('deviceTiles.getDetail', () => ({ unchanged: false, revision: 'r', detail }))
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
}

const hold = async (name: string): Promise<HTMLElement> => {
  fireEvent.contextMenu(await button(name))
  return screen.findByRole('dialog', { name }, { timeout: 3_000 })
}

const lamp = (status: string): DeviceDetail => {
  const base = lampDetail(1)
  return detailOf(
    { ...base.tile, stateText: text('19.5°') },
    {
      facts: [{ id: 'now', icon: 'sun', text: text('Now 20.5 °C'), tone: 'muted' }],
      rows: [
        {
          id: 'color',
          icon: 'palette',
          label: text('Colour'),
          status: text(status),
          pills: [],
          controls: [press('color.warm', 'Warm white'), press('color.cool', 'Cool white')],
        },
      ],
    },
  )
}

beforeEach(() => {
  resetHost()
  change({ language: 'it' })
})
afterEach(() => cleanup())

describe('the sheet', () => {
  it('writes every number as the language writes it', async () => {
    serve(lamp('2703 K'))
    open()
    const shown = await hold('Lamp')
    await within(shown).findByRole('button', { name: 'Warm white' })
    expect(shown.textContent).toContain('19,5°')
    expect(shown.textContent).toContain('Now 20,5 °C')
    expect(shown.textContent).not.toMatch(/\d\.\d/)
  })

  it('draws the colours as dots, the one the light says with a ring', async () => {
    serve(lamp('2703 K'))
    open()
    const shown = await hold('Lamp')
    const warm = await within(shown).findByRole('button', { name: 'Warm white' })
    const cool = within(shown).getByRole('button', { name: 'Cool white' })
    expect(warm.textContent).toBe('')
    expect(warm.getAttribute('aria-selected')).toBe('true')
    expect(cool.getAttribute('aria-selected')).toBe('false')
    expect(JSON.parse(warm.getAttribute('data-box') ?? '{}')).toMatchObject({
      width: 44,
      height: 44,
    })
    fireEvent.click(cool)
    await pause()
    expect(host.sent.map((one) => Reflect.get(Object(one.input), 'controlId'))).toEqual([
      'color.cool',
    ])
  })
})
