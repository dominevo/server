// @vitest-environment jsdom
/**
 * `adaptiveSections` is the admin pages' section chrome; the default keeps the library's own.
 * Each case pins one difference between the two so neither can drift into the other.
 */
import type { ConfigTextField, ConfigUISchema, ConfigWidgetField } from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigFormBuilder, type ConfigFormBuilderProps } from '../config-form-builder.js'
import type { ConfigFormFieldProps } from '../config-form-field.js'

afterEach(() => cleanup())

const noop = () => {}

const text = (key: string, extra: Partial<ConfigTextField> = {}): ConfigTextField => ({
  type: 'text',
  key,
  label: key,
  ...extra,
})

function renderForm(
  schema: ConfigUISchema,
  props: Partial<ConfigFormBuilderProps> = {},
  values: Record<string, unknown> = {},
) {
  return render(<ConfigFormBuilder schema={schema} values={values} onChange={noop} {...props} />)
}

describe('ConfigFormBuilder › adaptiveSections', () => {
  const untitled: ConfigUISchema = {
    sections: [{ id: 'bare', title: '', fields: [text('host')] }],
  }

  it('keeps the header row of an untitled section by default, drops it when adaptive', () => {
    const plain = renderForm(untitled)
    expect(plain.container.querySelector('h3')).not.toBeNull()
    cleanup()
    const adaptive = renderForm(untitled, { adaptiveSections: true })
    expect(adaptive.container.querySelector('h3')).toBeNull()
    expect(adaptive.container.querySelector('[data-settings-section="bare"]')).not.toBeNull()
  })

  it('draws a section declared with no fields by default, never when adaptive', () => {
    const empty: ConfigUISchema = {
      sections: [{ id: 'none', title: 'None', fields: [] }],
    }
    expect(
      renderForm(empty).container.querySelector('[data-settings-section="none"]'),
    ).not.toBeNull()
    cleanup()
    expect(
      renderForm(empty, { adaptiveSections: true }).container.querySelector(
        '[data-settings-section="none"]',
      ),
    ).toBeNull()
  })

  it('resolves a showWhen default across the form by default, within the section when adaptive', () => {
    const schema: ConfigUISchema = {
      sections: [
        { id: 'a', title: 'A', fields: [text('mode', { default: 'on' })] },
        {
          id: 'b',
          title: 'B',
          fields: [text('detail', { showWhen: { field: 'mode', equals: 'on' } })],
        },
      ],
    }
    expect(renderForm(schema).container.querySelector('[data-settings-section="b"]')).not.toBeNull()
    cleanup()
    expect(
      renderForm(schema, { adaptiveSections: true }).container.querySelector(
        '[data-settings-section="b"]',
      ),
    ).toBeNull()
  })

  it('never seals a header-less accordion that starts collapsed', () => {
    const schema: ConfigUISchema = {
      sections: [
        {
          id: 'acc',
          title: '',
          style: 'accordion',
          defaultCollapsed: true,
          fields: [text('host')],
        },
      ],
    }
    renderForm(schema, { adaptiveSections: true })
    expect(screen.getByText('host')).toBeTruthy()
  })
})

describe('ConfigFormBuilder › fieldComponent and visibilityContext', () => {
  it('hands every field to the host component', () => {
    const schema: ConfigUISchema = {
      sections: [{ id: 's', title: 'S', fields: [text('host')] }],
    }
    const Host = ({ field }: ConfigFormFieldProps) => (
      <div data-testid="host-field">{field.key}</div>
    )
    renderForm(schema, { fieldComponent: Host })
    expect(screen.getByTestId('host-field').textContent).toBe('host')
  })

  it('reads showWhen from the context without letting it become a value', () => {
    const schema: ConfigUISchema = {
      sections: [
        {
          id: 's',
          title: 'S',
          fields: [text('detail', { showWhen: { field: 'elsewhere', equals: 'yes' } })],
        },
      ],
    }
    renderForm(schema, { visibilityContext: { elsewhere: 'yes' } })
    expect(screen.getByText('detail')).toBeTruthy()
    cleanup()
    renderForm(schema)
    expect(screen.queryByText('detail')).toBeNull()
  })
})

const widget = (key: string): ConfigWidgetField => ({
  type: 'widget',
  key,
  label: key,
  widgetId: 'addon/stub',
})

/** Stand-in field component: a marker element, so a widget needs no registry. */
const Marker = ({ field }: ConfigFormFieldProps) => <div data-testid={`f-${field.key}`} />

describe('ConfigFormBuilder › adaptiveSections structure', () => {
  const loneWidget: ConfigUISchema = {
    sections: [{ id: 'w', title: 'W', fields: [widget('panel')] }],
  }

  it('mounts a lone widget straight in the card when adaptive, inside the grid otherwise', () => {
    renderForm(loneWidget, { adaptiveSections: true, fieldComponent: Marker })
    const card = screen.getByTestId('f-panel').parentElement
    expect(card?.getAttribute('data-settings-section')).toBe('w')
    cleanup()
    renderForm(loneWidget, { fieldComponent: Marker })
    const grid = screen.getByTestId('f-panel').parentElement
    expect(grid?.getAttribute('data-settings-section')).toBeNull()
  })

  it('keys sections as id-index so two sections sharing an id both render', () => {
    const twins: ConfigUISchema = {
      sections: [
        { id: 'dup', title: 'One', fields: [text('a')] },
        { id: 'dup', title: 'Two', fields: [text('b')] },
      ],
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { container } = renderForm(twins, { adaptiveSections: true })
      expect(container.querySelectorAll('[data-settings-section="dup"]')).toHaveLength(2)
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  it('keeps the h3 of a section with no title when not adaptive', () => {
    const described: ConfigUISchema = {
      sections: [{ id: 'd', title: '', description: 'About it', fields: [text('host')] }],
    }
    const plain = renderForm(described)
    expect(plain.container.querySelector('h3')).not.toBeNull()
    cleanup()
    expect(
      renderForm(described, { adaptiveSections: true }).container.querySelector('h3'),
    ).toBeNull()
  })
})

describe('ConfigFormBuilder › onChangeMany', () => {
  it('merges into the values of the moment it resolves, not of the render that created it', () => {
    const schema: ConfigUISchema = {
      sections: [{ id: 's', title: 'S', fields: [text('a')] }],
    }
    let staleChangeMany: ConfigFormFieldProps['onChangeMany']
    const Capture = ({ onChangeMany }: ConfigFormFieldProps) => {
      staleChangeMany ??= onChangeMany
      return null
    }
    const seen: Record<string, unknown>[] = []
    const onChange = (next: Record<string, unknown>) => {
      seen.push(next)
    }
    const view = render(
      <ConfigFormBuilder
        schema={schema}
        values={{ a: 1 }}
        onChange={onChange}
        fieldComponent={Capture}
      />,
    )
    view.rerender(
      <ConfigFormBuilder
        schema={schema}
        values={{ a: 2 }}
        onChange={onChange}
        fieldComponent={Capture}
      />,
    )
    staleChangeMany?.({ b: 1 })
    expect(seen).toEqual([{ a: 2, b: 1 }])
  })
})
