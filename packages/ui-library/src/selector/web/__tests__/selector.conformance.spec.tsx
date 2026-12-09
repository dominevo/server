import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'
import {
  SELECTOR_CONFORMANCE_CASES,
  type SelectorHarness,
} from '../../conformance/selector-conformance'
import { Selector } from '../Selector'
import { CAMERAS, DESKTOP, setWindowSize } from './selector-test-utils'

/** The web renderer behind the shared conformance harness. */
function webHarness(): SelectorHarness {
  let ticked: readonly string[] = []

  function Multi(): ReactElement {
    const [value, setValue] = useState<readonly string[]>([])
    return (
      <Selector
        kind="multi"
        label="Cameras"
        options={CAMERAS}
        value={value}
        emptyMeans="none"
        onChange={(next) => {
          ticked = next
          setValue(next)
        }}
      />
    )
  }
  let multiOpened = false

  return {
    toggle(value) {
      if (!multiOpened) {
        render(<Multi />)
        fireEvent.click(screen.getByRole('combobox'))
        multiOpened = true
      }
      fireEvent.click(document.querySelector(`[role="option"][data-value="${value}"]`) as Element)
      return ticked
    },
    pick(value) {
      const onChange = vi.fn()
      const view = render(
        <Selector
          kind="single"
          label="Camera"
          options={CAMERAS}
          value={null}
          onChange={onChange}
        />,
      )
      fireEvent.click(view.getAllByRole('combobox').at(-1) as Element)
      fireEvent.click(document.querySelector(`[role="option"][data-value="${value}"]`) as Element)
      const committed = onChange.mock.calls[0]?.[0] as string
      return { committed, closed: screen.queryByRole('listbox') === null }
    },
    headerActionKind(emptyMeans) {
      const view = render(
        <Selector
          kind="multi"
          label="Probe"
          options={CAMERAS}
          value={ticked}
          emptyMeans={emptyMeans}
          onChange={() => undefined}
        />,
      )
      fireEvent.click(view.getAllByRole('combobox').at(-1) as Element)
      const action = document.querySelector('[data-testid="selector-header-action"]')
      const kind = action?.getAttribute('data-kind')
      view.unmount()
      return kind === 'all' || kind === 'clear' ? kind : null
    },
  }
}

describe('Selector (web) runs the shared conformance cases', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))
  afterEach(cleanup)
  for (const c of SELECTOR_CONFORMANCE_CASES) {
    it(c.name, () => c.run(webHarness()))
  }
})
