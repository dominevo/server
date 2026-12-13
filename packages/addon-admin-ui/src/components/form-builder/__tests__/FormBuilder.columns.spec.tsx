/**
 * FormBuilder — the section grid follows the shared form-grid tiers.
 * `columns` is a maximum; a textarea takes the whole row.
 */
import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { ConfigField, ConfigUISchema } from '@dominevo/types'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    ConfigFormField: ({ field }: { readonly field: ConfigField }) => (
      <div data-testid="form-field" data-type={field.type} />
    ),
  }
})

import { ConfigFormBuilder } from '@dominevo/ui-library'
import { ADMIN_FORM_PROPS } from '../admin-form-props'

function schemaOf(columns: 1 | 2 | 3 | 4 | undefined): ConfigUISchema {
  return {
    sections: [
      {
        id: 's',
        title: 'S',
        ...(columns !== undefined ? { columns } : {}),
        fields: [
          { type: 'text', key: 'a', label: 'A' },
          { type: 'text', key: 'b', label: 'B' },
        ],
      },
    ],
  }
}

function gridClass(columns: 1 | 2 | 3 | 4 | undefined): string {
  const { container } = render(
    <ConfigFormBuilder
      {...ADMIN_FORM_PROPS}
      schema={schemaOf(columns)}
      values={{}}
      onChange={() => {}}
    />,
  )
  const grid = container.querySelector('.grid')
  if (!(grid instanceof HTMLElement)) throw new Error('grid not rendered')
  return grid.className
}

describe('FormBuilder › section grid tiers', () => {
  it('unset columns earns 2, 3 and 4 tracks with the container width', () => {
    const cls = gridClass(undefined)
    expect(cls).toContain('@[480px]:grid-cols-2')
    expect(cls).toContain('@[880px]:grid-cols-3')
    expect(cls).toContain('@[1320px]:grid-cols-4')
  })

  it('columns: 2 is exactly two tracks, never three or four', () => {
    const cls = gridClass(2)
    expect(cls).toContain('@[480px]:grid-cols-2')
    expect(cls).not.toContain('grid-cols-3')
    expect(cls).not.toContain('grid-cols-4')
  })

  it('columns: 1 is one column capped at max-w-3xl', () => {
    const cls = gridClass(1)
    expect(cls).toContain('grid-cols-1')
    expect(cls).toContain('max-w-3xl')
    expect(cls).not.toContain('@[480px]:grid-cols-2')
  })

  it('a tags field takes the whole row', () => {
    const schema: ConfigUISchema = {
      sections: [
        {
          id: 's',
          title: 'S',
          fields: [
            { type: 'text', key: 'a', label: 'A' },
            { type: 'tags', key: 't', label: 'T' },
          ],
        },
      ],
    }
    const { container } = render(
      <ConfigFormBuilder {...ADMIN_FORM_PROPS} schema={schema} values={{}} onChange={() => {}} />,
    )
    expect(container.querySelector('.col-span-full')).not.toBeNull()
  })
})
