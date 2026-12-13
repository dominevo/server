// @vitest-environment jsdom
/**
 * `adaptiveSections` is the admin pages' section chrome; the default keeps the library's own.
 * Each case pins one difference between the two so neither can drift into the other.
 */
import type { ConfigField, ConfigUISchema } from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigFormBuilder } from '../config-form-builder.js'
import type { ConfigFormFieldProps } from '../config-form-field.js'

afterEach(() => cleanup())

const noop = () => {}

const text = (key: string, extra: Partial<ConfigField> = {}): ConfigField => ({
  type: 'text',
  key,
  label: key,
  ...extra,
})

function renderForm(
  schema: ConfigUISchema,
  props: Partial<Parameters<typeof ConfigFormBuilder>[0]> = {},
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
      <div data-testid="host-field">{'key' in field ? field.key : ''}</div>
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
