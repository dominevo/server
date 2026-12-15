/**
 * The "Run now" choice of an automation (planning#1265): the conditions are
 * evaluated by default, and unticking the box is the only way to run past them.
 * The row menu item is disabled for a disabled automation.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AutomationActions } from '../AutomationList'
import { RunNowDialog } from '../RunNowDialog'

function renderDialog(onRun = vi.fn()) {
  render(
    <RunNowDialog automationName="Feed the cat" running={false} onRun={onRun} onCancel={vi.fn()} />,
  )
  return onRun
}

describe('RunNowDialog', () => {
  it('evaluates the conditions by default', () => {
    const onRun = renderDialog()
    const box = screen.getByRole('checkbox')
    expect(box).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /run now/i }))
    expect(onRun).toHaveBeenCalledWith(true)
  })

  it('unticked, runs the actions past the conditions', () => {
    const onRun = renderDialog()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /run now/i }))
    expect(onRun).toHaveBeenCalledWith(false)
  })
})

describe('RunNowDialog after the request', () => {
  const dialog = (watch: 'waiting' | 'seen' | 'missing') =>
    render(
      <RunNowDialog
        automationName="Feed the cat"
        running={false}
        watch={watch}
        onRun={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

  it('says Requested while the run has not appeared, with no Run button to press twice', () => {
    dialog('waiting')
    expect(screen.getByRole('status')).toHaveTextContent(/requested/i)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /run now/i })).toBeNull()
  })

  it('shows a visible alert when no run appeared', () => {
    dialog('missing')
    expect(screen.getByRole('alert')).toHaveTextContent(/no run appeared/i)
  })

  it('confirms once the run is in the history', () => {
    dialog('seen')
    expect(screen.getByRole('status')).toHaveTextContent(/in the history/i)
  })
})

describe('AutomationActions run item', () => {
  const open = (enabled: boolean, onRun = vi.fn()) => {
    render(
      <AutomationActions
        unreadable={null}
        enabled={enabled}
        onRun={onRun}
        onEdit={vi.fn()}
        onToggleLogs={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    return onRun
  }

  it('asks to run an enabled automation', () => {
    const onRun = open(true)
    fireEvent.click(screen.getByRole('button', { name: /run now/i }))
    expect(onRun).toHaveBeenCalledTimes(1)
  })

  it('a disabled automation cannot be run, and the item says why', () => {
    const onRun = open(false)
    const item = screen.getByRole('button', { name: /run now/i })
    fireEvent.click(item)
    expect(onRun).not.toHaveBeenCalled()
    expect(screen.getByText(/enable the automation/i)).toBeInTheDocument()
  })
})
