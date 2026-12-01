// @vitest-environment jsdom
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScrollToSetting, type SettingsTarget } from '../use-scroll-to-setting'

function Probe({ target }: { readonly target: SettingsTarget }): null {
  useScrollToSetting(target)
  return null
}

function mount(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.appendChild(host)
  return host
}

describe('useScrollToSetting', () => {
  let scroll: ReturnType<typeof vi.fn>
  beforeEach(() => {
    scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
  })
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('scrolls to a section already on the page and rings it', () => {
    mount('<div data-settings-section="faces" id="s"></div>')
    render(<Probe target={{ section: 'faces', field: null }} />)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(document.getElementById('s')?.classList.contains('ring-2')).toBe(true)
  })

  it('scrolls to a field that renders AFTER the link was followed', async () => {
    mount('<div data-settings-section="faces" id="s"></div>')
    render(<Probe target={{ section: 'faces', field: 'minScore' }} />)
    expect(scroll).not.toHaveBeenCalled()
    await act(async () => {
      const field = document.createElement('div')
      field.setAttribute('data-settings-field', 'minScore')
      field.id = 'f'
      document.getElementById('s')?.appendChild(field)
      await Promise.resolve()
    })
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(document.getElementById('f')?.classList.contains('ring-2')).toBe(true)
  })

  it('falls back to the section when the field never renders', () => {
    vi.useFakeTimers()
    mount('<div data-settings-section="faces" id="s"></div>')
    render(<Probe target={{ section: 'faces', field: 'gone' }} />)
    expect(scroll).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(10_001)
    })
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(document.getElementById('s')?.classList.contains('ring-2')).toBe(true)
  })

  it('follows a legacy section alias', () => {
    mount('<div data-settings-section="faces" id="s"></div>')
    render(
      <Probe
        target={{
          section: 'cluster-step-models',
          field: null,
          aliases: { 'cluster-step-models': 'faces' },
        }}
      />,
    )
    expect(scroll).toHaveBeenCalledTimes(1)
  })
})
