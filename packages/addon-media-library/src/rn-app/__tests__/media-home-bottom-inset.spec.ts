// @vitest-environment jsdom
/**
 * MediaHomeScreen's scroller ends with the room the shell's bottom bar takes (host API 8,
 * planning#1241), and keeps its own padding on a host 7 viewer that still pads the body itself.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from '@testing-library/react'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { SPACING } from '../media-tokens.js'
import { setKitBottomInset } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  setKitBottomInset(undefined)
})

const padding = (): string | null => {
  const el = document.querySelector('[data-padding-bottom]')
  return el?.getAttribute('data-padding-bottom') ?? null
}

describe('MediaHomeScreen bottom inset', () => {
  it('adds the shell bar inset to the end of the page', () => {
    setKitBottomInset(() => 80)
    mountScreen(createElement(MediaHomeScreen))
    expect(padding()).toBe(String(SPACING['2xl'] + 80))
  })

  it('keeps its own padding on a host without useKitBottomInset (host API 7)', () => {
    mountScreen(createElement(MediaHomeScreen))
    expect(padding()).toBe(String(SPACING['2xl']))
  })
})
