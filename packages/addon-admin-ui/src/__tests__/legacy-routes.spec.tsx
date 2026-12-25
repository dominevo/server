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
import {
  collectPathConstants,
  extractRouteTable,
  isDeclared,
} from '../../../../scripts/check-admin-paths-declared'
import { NotFoundPage } from '../pages/NotFound'

const APP_SOURCE = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8')
const HOME_SOURCE = readFileSync(join(__dirname, '..', 'pages', 'home-routes.tsx'), 'utf8')
const DASHBOARDS_SOURCE = readFileSync(join(__dirname, '..', 'dashboards', 'routes.tsx'), 'utf8')
// Mounting the real <App/> needs the tRPC, auth and capability providers; the
// route table is instead read with the guard's own extractor (the same table the
// guard judges) and each dead address is checked against it, then rendered through
// the catch-all the table ends in.
const ROUTES = extractRouteTable(
  [
    { rel: 'App.tsx', content: APP_SOURCE },
    { rel: 'home-routes.tsx', content: HOME_SOURCE },
    { rel: 'dashboards/routes.tsx', content: DASHBOARDS_SOURCE },
  ],
  collectPathConstants([{ rel: 'App.tsx', content: APP_SOURCE }]),
)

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

  it('reads a real route table', () => {
    expect(ROUTES.size).toBeGreaterThan(10)
    expect(isDeclared('/home', ROUTES)).toBe(true)
    expect(isDeclared('/system/access', ROUTES)).toBe(true)
    // An old address with a new meaning: the dashboards, with the whole window.
    expect(isDeclared('/dashboard', ROUTES)).toBe(true)
  })

  it.each([
    '/system/logs',
    '/system',
    '/system/authentication',
    '/admin/system/settings',
    '/admin',
    '/cameras',
    '/archive',
    '/locations',
    '/retrain',
  ])('%s is not declared, so it renders not-found with a link to Home', (path) => {
    expect(isDeclared(path, ROUTES)).toBe(false)
    renderAt(path)
    expect(screen.getByText('Page not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('/home')
  })
})
