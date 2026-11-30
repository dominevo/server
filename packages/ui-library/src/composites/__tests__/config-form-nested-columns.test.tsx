// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ConfigUISchema } from '@dominevo/types'
import { ConfigFormBuilder } from '../config-form-builder'

/**
 * A nested group / sub-tabs reads the SECTION's `columns` through
 * FormColumnsContext: with `columns: 2` neither its own span nor its inner
 * grid may ever reach a third track.
 */
const schema: ConfigUISchema = {
  sections: [
    {
      id: 's',
      title: 'S',
      columns: 2,
      fields: [
        {
          type: 'group',
          key: 'g',
          label: 'G',
          span: 3,
          fields: [{ type: 'text', key: 'c', label: 'C' }],
        },
        {
          type: 'sub-tabs',
          key: 't',
          label: 'T',
          span: 3,
          tabs: [{ id: 'one', label: 'One', fields: [{ type: 'text', key: 'd', label: 'D' }] }],
        },
      ],
    },
  ],
}

function gridsOf(): readonly HTMLElement[] {
  const { container } = render(
    <ConfigFormBuilder schema={schema} values={{}} onChange={() => {}} />,
  )
  return Array.from(container.querySelectorAll<HTMLElement>('.grid'))
}

describe('nested group and sub-tabs honour the section columns', () => {
  it('no grid under a columns: 2 section has a third or fourth track', () => {
    const grids = gridsOf()
    // section grid + group inner grid + sub-tabs panel grid
    expect(grids.length).toBeGreaterThanOrEqual(3)
    for (const g of grids) {
      expect(g.className).not.toContain('grid-cols-3')
      expect(g.className).not.toContain('grid-cols-4')
    }
  })

  it('a span-3 group and sub-tabs clamp to two tracks', () => {
    const { container } = render(
      <ConfigFormBuilder schema={schema} values={{}} onChange={() => {}} />,
    )
    const spans = Array.from(container.querySelectorAll<HTMLElement>('[class*="col-span-"]'))
    expect(spans.length).toBeGreaterThan(0)
    for (const el of spans) {
      expect(el.className).not.toContain('@[880px]:col-span-3')
    }
  })
})
