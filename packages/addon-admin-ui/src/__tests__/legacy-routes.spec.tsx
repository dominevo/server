// @vitest-environment jsdom
/**
 * D1135: a renamed page takes its new address and the old one is gone. The router
 * keeps no redirect for any address that ever existed; an address nothing declares
 * renders the not-found page, whose one way out is Home.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { NotFoundPage } from '../pages/NotFound'

const APP_SOURCE = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8')

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/home" element={<div>home</div>} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('the admin router after the regroup', () => {
  it('declares no Navigate route', () => {
    expect(APP_SOURCE).not.toMatch(/<Navigate\b/)
    expect(APP_SOURCE).not.toMatch(/\bNavigate\b.*from 'react-router-dom'/)
  })

  it('sends an unknown path to the not-found page, not to Devices', () => {
    expect(APP_SOURCE).toMatch(/<Route path="\*" element=\{<NotFoundPage \/>\} \/>/)
  })

  it.each([
    '/system/logs',
    '/archive',
    '/locations',
  ])('%s is not declared, so it renders not-found with a link to Home', (path) => {
    expect(APP_SOURCE).not.toContain(`path="${path}"`)
    renderAt(path)
    expect(screen.getByText('Page not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('/home')
  })
})
