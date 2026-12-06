/**
 * Diagnostics (`/system/diagnostics`) hosts Logs, Jobs, Terminal, Capabilities and the API
 * explorer as `?tab=` tabs; System (`/system/settings`) keeps only Settings. The pages that used
 * to stand alone are gone, with no redirect. Secrets moved to Data, and its sub-view
 * param is `secretsView` because Records owns `view`.
 */
import { describe, expect, it } from 'vitest'
import {
  DIAGNOSTICS_PAGE_PATH,
  DIAGNOSTICS_TABS,
  SYSTEM_PAGE_PATH,
  diagnosticsTabHref,
} from '../system-page-url'

describe('diagnosticsTabHref', () => {
  it('names the tab on the Diagnostics page', () => {
    expect(diagnosticsTabHref('capabilities')).toBe(`${DIAGNOSTICS_PAGE_PATH}?tab=capabilities`)
  })

  it('keeps the query an old link carried', () => {
    expect(diagnosticsTabHref('capabilities', '?node=hub')).toBe(
      `${DIAGNOSTICS_PAGE_PATH}?node=hub&tab=capabilities`,
    )
  })

  it('a stale ?tab= in the carried query never wins over the target tab', () => {
    expect(diagnosticsTabHref('capabilities', '?tab=bogus')).toBe(
      `${DIAGNOSTICS_PAGE_PATH}?tab=capabilities`,
    )
  })
})

describe('Diagnostics tabs', () => {
  it('declares the five tabs', () => {
    expect([...DIAGNOSTICS_TABS]).toEqual([
      'logs',
      'jobs',
      'terminal',
      'capabilities',
      'api-explorer',
    ])
  })

  it('the System page itself stays at the path every old link and the sidebar use', () => {
    expect(SYSTEM_PAGE_PATH).toBe('/system/settings')
  })
})
