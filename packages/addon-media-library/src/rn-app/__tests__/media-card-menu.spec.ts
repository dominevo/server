import { beforeEach, describe, expect, it } from 'vitest'
import { CARD_MENU_REPEAT_MS, cardMenuProps, resetCardMenuForTests } from '../media-card-menu.js'

/** One card, a counted opening, and a clock the spec moves. */
function card(): {
  readonly opened: () => number
  readonly prevented: () => number
  readonly at: (ms: number) => void
  readonly press: () => void
  readonly contextMenu: () => void
} {
  let opened = 0
  let prevented = 0
  let clock = 10_000
  // the screen builds the props again at every render, as here
  const props = (): ReturnType<typeof cardMenuProps> =>
    cardMenuProps(
      () => {
        opened += 1
      },
      'Options',
      () => clock,
    )
  return {
    opened: () => opened,
    prevented: () => prevented,
    at: (ms) => {
      clock = ms
    },
    press: () => props().onLongPress(),
    contextMenu: () =>
      props().onContextMenu({
        preventDefault: () => {
          prevented += 1
        },
      }),
  }
}

beforeEach(resetCardMenuForTests)

describe('a card menu opens once per gesture', () => {
  it('a touch browser reporting one long press twice opens one menu, and its own menu stays back', () => {
    const c = card()
    c.press()
    c.at(10_040)
    c.contextMenu()
    expect(c.opened()).toBe(1)
    expect(c.prevented()).toBe(1)
  })

  it('whichever of the two reports comes first', () => {
    const c = card()
    c.contextMenu()
    c.at(10_300)
    c.press()
    expect(c.opened()).toBe(1)
  })

  it('a later gesture is a second wish', () => {
    const c = card()
    c.press()
    c.at(10_000 + CARD_MENU_REPEAT_MS)
    c.contextMenu()
    expect(c.opened()).toBe(2)
  })

  it('two long presses, or two secondary clicks, are two wishes', () => {
    const c = card()
    c.press()
    c.at(10_100)
    c.press()
    expect(c.opened()).toBe(2)
    resetCardMenuForTests()
    c.contextMenu()
    c.at(10_200)
    c.contextMenu()
    expect(c.opened()).toBe(4)
  })
})
