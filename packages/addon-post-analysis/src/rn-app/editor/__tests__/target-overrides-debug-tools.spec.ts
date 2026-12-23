/**
 * The per-notifier `Debug tools` switch (planning#1499): where it sits, what it writes, how it is
 * worded for the app's own notifier versus any other, and where it is not offered at all.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NcTargetOverrides } from '../../form/nc-wire.js'
import { APP_EN, APP_IT } from '../../i18n/app-strings.js'

const toggles: Array<{ onValueChange: (next: boolean) => void }> = []

vi.mock('react-native', () => {
  const el = (tag: string) => (props: { children?: React.ReactNode }) =>
    React.createElement(tag, null, props.children)
  return { View: el('div'), Text: el('span') }
})
vi.mock('@dominevo/viewer-kit', () => ({
  Section: (p: { children?: React.ReactNode }) => React.createElement('section', null, p.children),
  SelectRow: () => React.createElement('i', { 'data-row': 'picture' }),
  ToggleRow: (p: {
    label: string
    description?: string
    value: boolean
    onValueChange: (next: boolean) => void
  }) => {
    toggles.push({ onValueChange: p.onValueChange })
    return React.createElement('i', {
      'data-row': 'debug',
      'data-label': p.label,
      'data-on': String(p.value),
      'data-desc': p.description,
    })
  },
  useKitTheme: () => ({ colors: {} }),
}))
vi.mock('../../use-nc-t.js', () => ({ useNcT: () => (k: string) => APP_EN[k] ?? k }))
vi.mock('../ConditionField.js', () => ({
  ScheduleField: () => React.createElement('i', { 'data-row': 'hours' }),
}))

import { TargetOverridesFields } from '../sections/TargetOverridesFields.js'

function render(
  targets: React.ComponentProps<typeof TargetOverridesFields>['targets'],
  overrides: NcTargetOverrides,
  onChange: (next: NcTargetOverrides) => void = () => undefined,
): string {
  return renderToStaticMarkup(
    React.createElement(TargetOverridesFields, { targets, overrides, onChange }),
  )
}

const rows = (html: string): string[] =>
  [...html.matchAll(/data-row="(\w+)"/g)].map((m) => m[1] ?? '')

beforeEach(() => {
  toggles.length = 0
})

describe('the Debug tools switch in a notifier block', () => {
  it('sits between the Picture row and the Active hours field', () => {
    const html = render([{ id: 'a', name: 'Phone', debugTools: 'app' }], {})
    expect(rows(html)).toEqual(['picture', 'debug', 'hours'])
    expect(html).toContain('data-label="Debug tools"')
  })

  it('words the app notifier by its answers, and adds precedence only when on', () => {
    const off = render([{ id: 'a', name: 'Phone', debugTools: 'app' }], {})
    expect(off).toContain(`data-desc="${APP_EN['app.rules.overrideDebugToolsApp']}"`)
    const on = render([{ id: 'a', name: 'Phone', debugTools: 'app' }], { a: { debugTools: true } })
    expect(on).toContain('data-on="true"')
    expect(on).toContain(
      'Boxes and zones on the picture, with the answers to give in the notification. It takes precedence over the picture chosen above.',
    )
  })

  it('words any other notifier as one picture with no answers', () => {
    const off = render([{ id: 'a', name: 'Mail', debugTools: 'other' }], {})
    expect(off).toContain('data-desc="A picture with boxes and zones, with no answers in the notification."')
    const on = render([{ id: 'a', name: 'Mail', debugTools: 'other' }], { a: { debugTools: true } })
    expect(on).toContain('with no answers in the notification. It takes precedence over the picture chosen above.')
  })

  it('words a group by the picture plus the answers its app members can give', () => {
    const off = render([{ id: 'g', name: 'Family', debugTools: 'group' }], {})
    expect(off).toContain(
      'data-desc="A picture with boxes and zones. People who receive it in the app can also give the answers."',
    )
    const on = render([{ id: 'g', name: 'Family', debugTools: 'group' }], { g: { debugTools: true } })
    expect(on).toContain('can also give the answers. It takes precedence over the picture chosen above.')
  })

  it('is absent where the hub would not honour it', () => {
    const html = render([{ id: 'a', name: 'Speaker' }], {})
    expect(rows(html)).toEqual(['picture', 'hours'])
  })

  it('turning it on writes true and keeps the other overrides', () => {
    const onChange = vi.fn()
    render([{ id: 'a', name: 'Phone', debugTools: 'app' }], { a: { attachment: 'gif' } }, onChange)
    toggles[0]?.onValueChange(true)
    expect(onChange).toHaveBeenCalledWith({ a: { attachment: 'gif', debugTools: true } })
  })

  it('turning it off removes the key, and an entry with nothing else disappears', () => {
    const onChange = vi.fn()
    render(
      [
        { id: 'a', name: 'Phone', debugTools: 'app' },
        { id: 'b', name: 'Mail', debugTools: 'other' },
      ],
      { a: { debugTools: true }, b: { debugTools: true, attachment: 'clip' } },
      onChange,
    )
    toggles[0]?.onValueChange(false)
    expect(onChange).toHaveBeenLastCalledWith({ b: { debugTools: true, attachment: 'clip' } })
    toggles[1]?.onValueChange(false)
    expect(onChange).toHaveBeenLastCalledWith({ a: { debugTools: true }, b: { attachment: 'clip' } })
  })

  it('is spelled in Italian too', () => {
    expect(APP_IT['app.rules.overrideDebugTools']).toBe('Strumenti di debug')
    expect(APP_IT['app.rules.overrideDebugToolsApp']).toBe(
      "Riquadri e zone sull'immagine, con le risposte da dare nella notifica.",
    )
    expect(APP_IT['app.rules.overrideDebugToolsOther']).toBe(
      "Un'immagine con riquadri e zone, senza risposte nella notifica.",
    )
    expect(APP_IT['app.rules.overrideDebugToolsGroup']).toBe(
      "Un'immagine con riquadri e zone. Chi la riceve nell'app può anche dare le risposte.",
    )
    expect(APP_IT['app.rules.overrideDebugToolsPrecedence']).toBe(
      "Ha la precedenza sull'immagine scelta sopra.",
    )
  })
})
