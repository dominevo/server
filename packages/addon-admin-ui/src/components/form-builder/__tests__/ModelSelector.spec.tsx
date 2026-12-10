// @vitest-environment jsdom
/**
 * ModelSelector (the `model-selector` config field) after the move of its flat
 * list onto the shared selector core. Pins, per case: which entries are listed
 * (legacy never), what a row shows, what a click does, the selected tick, the
 * disabled field, search, the empty list, the empty catalog, the custom path
 * tab, the grouped (family) catalog and the footer.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigModelSelectorField, ModelCatalogEntry } from '../../../types/config-ui'
import { ModelSelector } from '../ModelSelector'

afterEach(cleanup)

function entry(id: string, name: string, over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return {
    id,
    name,
    description: `${name} description`,
    inputSize: { width: 640, height: 480 },
    labels: [{ id: 'a' }, { id: 'b' }],
    formats: {
      onnx: { url: 'u', sizeMB: 12 },
      openvino: { url: 'v', sizeMB: 14 },
    },
    ...over,
  } as ModelCatalogEntry
}

function field(over: Partial<ConfigModelSelectorField>): ConfigModelSelectorField {
  return {
    type: 'model-selector',
    key: 'model',
    label: 'Model',
    ...over,
  } as ConfigModelSelectorField
}

const FLAT = [
  entry('face-a', 'Face A'),
  entry('face-old', 'Face Old', { legacy: true }),
  entry('plate', 'Plate reader', { formats: undefined, labels: [] }),
]

describe('ModelSelector flat catalog', () => {
  it('lists non-legacy entries with size, dimensions, formats and label count', () => {
    render(<ModelSelector field={field({ catalog: FLAT })} value="" onChange={vi.fn()} />)
    const rows = screen.getAllByRole('option')
    expect(rows).toHaveLength(2)
    expect(screen.queryByText('Face Old')).toBeNull()
    const first = within(rows[0] as HTMLElement)
    expect(first.getByText('Face A')).toBeTruthy()
    expect(first.getByText('Face A description')).toBeTruthy()
    expect(first.getByText('640x480')).toBeTruthy()
    expect(first.getByText('12-14 MB')).toBeTruthy()
    expect(first.getByText('onnx')).toBeTruthy()
    expect(first.getByText('openvino')).toBeTruthy()
    // An entry without formats or labels shows only its dimensions.
    const plate = within(rows[1] as HTMLElement)
    expect(plate.getByText('640x480')).toBeTruthy()
    expect(plate.queryByText('onnx')).toBeNull()
  })

  it('marks the current value and a click calls onChange with the model id', () => {
    const onChange = vi.fn()
    render(<ModelSelector field={field({ catalog: FLAT })} value="plate" onChange={onChange} />)
    const [face, plate] = screen.getAllByRole('option')
    expect(plate?.getAttribute('aria-selected')).toBe('true')
    expect(face?.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(face as HTMLElement)
    expect(onChange).toHaveBeenCalledWith('face-a')
  })

  it('a disabled field (prop or schema) refuses the click', () => {
    for (const props of [
      { disabled: true, f: field({ catalog: FLAT }) },
      { disabled: false, f: field({ catalog: FLAT, disabled: true }) },
    ]) {
      const onChange = vi.fn()
      render(
        <ModelSelector field={props.f} value="" onChange={onChange} disabled={props.disabled} />,
      )
      const row = screen.getAllByRole('option')[0] as HTMLElement
      expect(row.getAttribute('aria-disabled')).toBe('true')
      expect(row.className).toContain('opacity-50')
      fireEvent.click(row)
      expect(onChange).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('a catalog with only legacy entries shows the empty message, not a blank box', () => {
    render(
      <ModelSelector
        field={field({
          catalog: [entry('old', 'Old', { legacy: true })],
          allowCustomPath: false,
        })}
        value=""
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No models to choose from.')).toBeTruthy()
  })

  it('searches by name or description once the list is long', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      entry(`m${String(i)}`, `Model ${String(i)}`, {
        description: i === 4 ? 'finds cats' : 'plain',
      }),
    )
    render(<ModelSelector field={field({ catalog: many })} value="" onChange={vi.fn()} />)
    expect(screen.getAllByRole('option')).toHaveLength(9)
    fireEvent.change(screen.getByTestId('selector-search'), {
      target: { value: 'cats' },
    })
    const rows = screen.getAllByRole('option')
    expect(rows).toHaveLength(1)
    expect(within(rows[0] as HTMLElement).getByText('Model 4')).toBeTruthy()
  })
})

describe('ModelSelector around the list', () => {
  it('an empty catalog opens on the custom path, which edits the value', () => {
    const onChange = vi.fn()
    render(
      <ModelSelector
        field={field({ catalog: [], acceptFormats: ['onnx', 'tflite'] })}
        value="/data/m.onnx"
        onChange={onChange}
      />,
    )
    const input = screen.getByDisplayValue('/data/m.onnx')
    fireEvent.change(input, { target: { value: '/data/other.onnx' } })
    expect(onChange).toHaveBeenCalledWith('/data/other.onnx')
    expect(screen.getByText(/onnx, tflite/)).toBeTruthy()
  })

  it('switches between the catalog and the custom path, and shows the footer', () => {
    render(
      <ModelSelector
        field={field({
          catalog: FLAT,
          compatibilityNote: 'ONNX only.',
          conversionGuideUrl: 'https://example.test/convert',
        })}
        value=""
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByText('ONNX only.')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://example.test/convert')
    fireEvent.click(screen.getByText('Custom Path'))
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByPlaceholderText(/Enter path like/)).toBeTruthy()
  })

  it('a catalog that declares families keeps the family stepper, not the list', () => {
    const grouped = [
      entry('y-n', 'Y Nano', {
        group: { family: 'y', tier: 'n' },
      } as Partial<ModelCatalogEntry>),
      entry('y-s', 'Y Small', {
        group: { family: 'y', tier: 's' },
      } as Partial<ModelCatalogEntry>),
    ]
    const onChange = vi.fn()
    render(<ModelSelector field={field({ catalog: grouped })} value="y-n" onChange={onChange} />)
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    fireEvent.click(screen.getByText('Small'))
    expect(onChange).toHaveBeenCalledWith('y-s')
  })
})
