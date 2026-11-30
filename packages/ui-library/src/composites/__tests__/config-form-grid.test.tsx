// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ConfigUISchema } from '@dominevo/types'
import { ConfigFormBuilder } from '../config-form-builder'
import { SettingRow, SettingRows } from '../setting-row'

function schemaOf(columns: 1 | 2 | 3 | 4 | undefined): ConfigUISchema {
  return {
    sections: [
      {
        id: 's',
        title: 'S',
        ...(columns !== undefined ? { columns } : {}),
        fields: [
          { type: 'text', key: 'a', label: 'A' },
          { type: 'textarea', key: 'b', label: 'B' },
          {
            type: 'group',
            key: 'g',
            label: 'G',
            span: 2,
            fields: [{ type: 'text', key: 'c', label: 'C' }],
          },
        ],
      },
    ],
  }
}

function render_(columns: 1 | 2 | 3 | 4 | undefined, bare: boolean): HTMLElement {
  const { container } = render(
    <ConfigFormBuilder schema={schemaOf(columns)} values={{}} onChange={() => {}} bare={bare} />,
  )
  return container
}

function sectionGrid(container: HTMLElement): HTMLElement {
  const el = container.querySelector('.grid')
  if (!(el instanceof HTMLElement)) throw new Error('grid not rendered')
  return el
}

describe.each([false, true])('ConfigFormBuilder grid (bare=%s)', (bare) => {
  it('unset columns gets all four tiers', () => {
    const cls = sectionGrid(render_(undefined, bare)).className
    expect(cls).toContain('@[480px]:grid-cols-2')
    expect(cls).toContain('@[880px]:grid-cols-3')
    expect(cls).toContain('@[1320px]:grid-cols-4')
  })

  it('columns: 2 never yields a third track', () => {
    const cls = sectionGrid(render_(2, bare)).className
    expect(cls).not.toContain('grid-cols-3')
    expect(cls).not.toContain('grid-cols-4')
  })

  it('columns: 1 is one capped column', () => {
    const cls = sectionGrid(render_(1, bare)).className
    expect(cls).toContain('max-w-3xl')
    expect(cls).not.toContain('@[480px]:grid-cols-2')
  })

  it('a textarea takes the row without a span, and a group span is clamped', () => {
    const grid = sectionGrid(render_(undefined, bare))
    const spans = Array.from(grid.children).map((c) => c.className)
    expect(spans.some((c) => c.includes('col-span-full'))).toBe(true)
    // no raw col-span-2 (which would force an implicit column below the tier)
    expect(spans.some((c) => /(^|\s)col-span-2(\s|$)/.test(c))).toBe(false)
  })
})

describe('SettingRows', () => {
  it('is one column until the container reaches 880px, then two', () => {
    const { container } = render(
      <SettingRows>
        <SettingRow label="A">1</SettingRow>
        <SettingRow label="B">2</SettingRow>
      </SettingRows>,
    )
    const grid = container.querySelector('.grid')
    expect(grid?.className).toContain('grid-cols-1')
    expect(grid?.className).toContain('@[880px]:grid-cols-2')
    expect(container.querySelectorAll('[data-setting-row]')).toHaveLength(2)
  })
})
