// @vitest-environment jsdom
/** A name of one word too wide for its room shrinks a little before it is cut. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { host, resetHost } from '../../__tests__/host-stubs/viewer-kit'
import { BaseTile } from '../BaseTile'

afterEach(() => {
  cleanup()
  resetHost()
})

const draw = (name: string, room: number, natural: number): number | undefined => {
  host.widths.set('name-room', room)
  host.widths.set('name-measure', natural)
  render(
    <BaseTile
      data={{
        status: 'ok',
        size: { w: 2, h: 1 },
        name,
        line: 'Off',
        icon: 'lightbulb',
        tone: 'neutral',
      }}
    />,
  )
  const style: unknown = JSON.parse(screen.getByTestId('name-text').dataset['style'] ?? '{}')
  return Reflect.get(Object(style), 'fontSize')
}

describe('a name of one word', () => {
  it('keeps its size where it fits', () => {
    expect(draw('Lampadario', 100, 90)).toBe(16)
  })

  it('shrinks to the room it has, a point or two inside it', () => {
    expect(draw('Lampadario', 90, 100)).toBeCloseTo(14.08)
  })

  it('shrinks no further than 85 percent, and is cut there', () => {
    expect(draw('Lampadario', 50, 100)).toBeCloseTo(13.6)
  })

  it('is measured once, and then drawn once', () => {
    draw('Lampadario', 90, 100)
    expect(screen.getAllByText('Lampadario')).toHaveLength(1)
  })

  it('of two words is left to its lines', () => {
    host.widths.set('name-room', 50)
    host.widths.set('name-measure', 100)
    render(
      <BaseTile
        data={{
          status: 'ok',
          size: { w: 2, h: 1 },
          name: 'Big lamp',
          line: 'Off',
          icon: 'lightbulb',
          tone: 'neutral',
        }}
      />,
    )
    expect(screen.queryByTestId('name-measure')).toBeNull()
  })
})
