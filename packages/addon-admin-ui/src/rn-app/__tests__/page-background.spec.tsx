/** The background of a page (planning#1697): a named preset drawn from the theme, readable in both. */
import { DASHBOARD_BACKGROUNDS } from '@dominevo/types/client'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampOn } from '../../dashboards/__fixtures__/tiles'
import { PAGE_TINTS, TINT_STRENGTH, type TintToken } from '../map/page-tints'
import { open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(cleanup)

type Mode = 'dark' | 'light'
type Token = TintToken | 'foreground' | 'warningFill' | 'danger'

/** The viewer's values of the tokens at stake (viewer `src/theme/tokens.ts`). */
const THEME: Readonly<Record<Mode, Readonly<Record<Token, string>>>> = {
  dark: {
    background: '#0c0a09',
    foreground: '#fafaf9',
    foregroundMuted: '#a8a29e',
    primary: '#f59e42',
    info: '#60a5fa',
    success: '#4ade80',
    warning: '#fbbf24',
    warningFill: '#fbbf24',
    danger: '#f87171',
    heat: '#f06ac0',
  },
  light: {
    background: '#fafaf9',
    foreground: '#1c1917',
    foregroundMuted: '#57534e',
    primary: '#e67e22',
    info: '#2563eb',
    success: '#16a34a',
    warning: '#d97706',
    warningFill: '#b45309',
    danger: '#dc2626',
    heat: '#c01a78',
  },
}

/**
 * What is written straight on the page. The light theme's coloured words are written in the
 * foreground on a tinted page, so they are not in its list.
 */
const INKS: Readonly<Record<Mode, readonly Token[]>> = {
  dark: ['foreground', 'foregroundMuted', 'primary', 'warning', 'danger'],
  light: ['foreground', 'foregroundMuted'],
}

const channels = (hex: string): readonly number[] =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))

const luminance = (rgb: readonly number[]): number =>
  rgb
    .map((one) => one / 255)
    .map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4))
    .reduce((sum, one, at) => sum + one * ([0.2126, 0.7152, 0.0722][at] ?? 0), 0)

const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

const over = (top: string, under: string, strength: number): readonly number[] => {
  const below = channels(under)
  return channels(top).map((one, at) => one * strength + (below[at] ?? 0) * (1 - strength))
}

describe.each(['dark', 'light'] as const)('the words on a tinted page, %s', (mode) => {
  it.each(DASHBOARD_BACKGROUNDS)('are readable on %s', (preset) => {
    const colors = THEME[mode]
    for (const stop of PAGE_TINTS[preset]) {
      const page = luminance(over(colors[stop], colors.background, TINT_STRENGTH[mode]))
      for (const ink of INKS[mode]) {
        const ratio = contrast(luminance(channels(colors[ink])), page)
        expect(ratio, `${ink} on ${stop}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('is tinted by every preset', () => {
    for (const preset of DASHBOARD_BACKGROUNDS) {
      expect(PAGE_TINTS[preset][0], preset).not.toBe('background')
    }
  })
})

const TOKENS = Object.fromEntries(Object.keys(THEME.dark).map((token) => [token, token]))
const gradient = (): HTMLElement | null => screen.queryByTestId('page-background')
const stops = (): unknown =>
  JSON.parse(gradient()?.querySelector('[data-gradient]')?.getAttribute('data-gradient') ?? 'null')

async function show(background: string | undefined, mode: Mode = 'dark'): Promise<HTMLElement> {
  host.mode = mode
  host.colors = TOKENS
  const hub = servePage([lampOn(1)])
  if (background !== undefined) hub.background = background
  open()
  return screen.findByTestId('page-sentence', {}, { timeout: 3_000 })
}

describe('the background of a page', () => {
  it('is drawn from two tokens of the theme behind the page', async () => {
    await show('mist')
    await waitFor(() => expect(gradient()).not.toBeNull())
    expect(stops()).toEqual(['info', 'background'])
    expect(gradient()?.getAttribute('data-style')).toContain('"opacity":0.2')
  })

  it('fades two tints into the plain page at the bottom', async () => {
    await show('meadow')
    await waitFor(() => expect(gradient()).not.toBeNull())
    expect(stops()).toEqual(['success', 'info', 'background'])
  })

  it.each([undefined, 'aurora'])('is none for %s', async (background) => {
    await show(background)
    expect(gradient()).toBeNull()
  })

  it.each([
    ['dark', 'mist', 'primary'],
    ['light', 'mist', 'foreground'],
    ['light', 'aurora', 'warningFill'],
  ] as const)('writes the coloured words of a %s page on %s as %s', async (mode, preset, ink) => {
    const sentence = await show(preset, mode)
    const lights = sentence.querySelector('[data-testid="sentence-lights"]')
    expect(lights?.getAttribute('data-style')).toContain(`"color":"${ink}"`)
  })
})
