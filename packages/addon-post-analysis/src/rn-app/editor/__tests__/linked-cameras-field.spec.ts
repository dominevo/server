/**
 * The linked-cameras choice of a sensor rule (D1321): the hub's default is a choice of its own, a
 * rule that stored nothing shows it, and every choice is written as it is.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NcMediaPolicy } from '../../form/nc-wire.js'
import { EDITOR_EN } from '../../i18n/editor-strings-en.js'
import { EDITOR_IT } from '../../i18n/editor-strings-it.js'

interface SelectProps {
  readonly label: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly value: string
  readonly onChange: (next: string) => void
}

const selects: SelectProps[] = []

vi.mock('react-native', () => {
  const el = (tag: string) => (props: { children?: React.ReactNode }) =>
    React.createElement(tag, null, props.children)
  return { View: el('div'), Text: el('span') }
})
vi.mock('@dominevo/viewer-kit', () => ({
  SelectRow: (props: SelectProps) => {
    selects.push(props)
    return null
  },
  ToggleRow: () => null,
  useKitTheme: () => ({ colors: {} }),
}))
vi.mock('../../use-nc-t.js', () => ({ useNcT: () => (k: string) => EDITOR_EN[k] ?? k }))
vi.mock('../../ui/StepperRow.js', () => ({ StepperRow: () => null }))
vi.mock('../../ui/ChipMultiselect.js', () => ({ ChipMultiselect: () => null }))
vi.mock('../sections/SectionHint.js', () => ({ Hint: () => null }))

import { MediaPolicyFields } from '../sections/MediaPolicyFields.js'

function field(
  media: NcMediaPolicy,
  onChange: (next: NcMediaPolicy) => void = () => undefined,
): SelectProps | undefined {
  renderToStaticMarkup(React.createElement(MediaPolicyFields, { media, kind: 'sensor', onChange }))
  return selects.find((s) => s.label === EDITOR_EN['v2.nc.rules.editor.linkedCamerasLabel'])
}

beforeEach(() => {
  selects.length = 0
})

describe('the linked cameras of a sensor rule', () => {
  it('offers the hub default first, and shows it on a rule that stored nothing', () => {
    const shown = field({})
    expect(shown?.options.map((o) => o.label)).toEqual(['Hub default', 'Mosaic', 'One per camera'])
    expect(shown?.value).toBe(shown?.options[0]?.value)
  })

  it.each(['mosaic', 'each'] as const)('shows a stored %s', (stored) => {
    expect(field({ linkedCameras: stored })?.value).toBe(stored)
  })

  it.each(['mosaic', 'each'] as const)('writes %s on a rule that stored nothing', (choice) => {
    const onChange = vi.fn()
    field({}, onChange)?.onChange(choice)
    expect(onChange).toHaveBeenCalledWith({ linkedCameras: choice })
  })

  it('writes nothing for the hub default, over a stored choice', () => {
    const onChange = vi.fn()
    const shown = field({ linkedCameras: 'each' }, onChange)
    shown?.onChange(shown.options[0]?.value ?? '')
    expect(onChange).toHaveBeenCalledWith({ linkedCameras: undefined })
  })

  it('says a notifier that takes one picture gets the mosaic, in both languages', () => {
    const key = 'v2.nc.rules.editor.linkedCamerasHint'
    expect(EDITOR_EN[key]).toContain('A notifier that takes one picture always gets the mosaic')
    expect(EDITOR_IT[key]).toContain('riceve sempre il mosaico')
  })
})
