/** The back button, under the router of the app: the step is undone until the person agrees. */
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useLeaveGuard } from '../use-leave-guard'

function First() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => void navigate('/editor')}>
      Open
    </button>
  )
}

function Editor() {
  useLeaveGuard({ dirty: true, saving: false })
  return <p>Editor</p>
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  render(
    <ConfirmDialogProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<First />} />
          <Route path="/editor" element={<Editor />} />
        </Routes>
      </BrowserRouter>
    </ConfirmDialogProvider>,
  )
})
afterEach(cleanup)

it('asks at a step back, stays if told so, and goes back when the person agrees', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByText('Editor')
  act(() => window.history.back())
  fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.pathname).toBe('/editor')
  expect(screen.getByText('Editor')).toBeTruthy()

  act(() => window.history.back())
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('button', { name: 'Open' })).toBeTruthy()
  expect(window.location.pathname).toBe('/')
})
