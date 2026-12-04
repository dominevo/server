// @vitest-environment jsdom
/**
 * The permission tree is drawn from the catalog alone (planning#921): an app that only the
 * catalog knows renders with no code change, a Revoked root greys its features, and a pick
 * reports the feature id and the choice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { FeatureCatalogEntry } from '@dominevo/types'
import { PermissionTree } from '../PermissionTree'

const entry = (
  kind: 'app-root' | 'feature',
  id: string,
  app: string,
  fallback: string,
  defaultRoles: readonly ('admin' | 'viewer')[],
): FeatureCatalogEntry => ({
  kind,
  id,
  app,
  addonId: `addon-${app}`,
  label: { key: `perm.${id}`, fallback },
  defaultRoles: [...defaultRoles],
})

const CATALOG: readonly FeatureCatalogEntry[] = [
  entry('app-root', 'app:viewer', 'viewer', 'Viewer app', ['admin', 'viewer']),
  entry('feature', 'analytics.faces', 'viewer', 'Face gallery', ['admin', 'viewer']),
  entry('feature', 'analytics.retrain', 'viewer', 'Retraining', ['admin']),
  // An app only this fixture knows: no code names it.
  entry('app-root', 'app:zeta-tool', 'zeta-tool', 'Zeta tool', ['admin']),
  entry('feature', 'zeta.run', 'zeta-tool', 'Run Zeta jobs', ['admin']),
]

afterEach(() => {
  cleanup()
})

describe('PermissionTree', () => {
  it('renders an app that exists only in the catalog, root first', () => {
    render(<PermissionTree catalog={CATALOG} overrides={{}} onChange={() => undefined} />)
    const group = screen.getByRole('group', { name: 'Zeta tool' })
    const rows = [...group.querySelectorAll('[data-permission-id]')]
    expect(rows.map((row) => row.getAttribute('data-permission-id'))).toEqual([
      'app:zeta-tool',
      'zeta.run',
    ])
  })

  it('labels the default with the declared state', () => {
    render(<PermissionTree catalog={CATALOG} overrides={{}} onChange={() => undefined} />)
    const faces = screen.getByTestId('permission-row-analytics.faces')
    expect(within(faces).getByRole('radio', { name: 'Default (on)' })).toBeDefined()
    const retrain = screen.getByTestId('permission-row-analytics.retrain')
    expect(within(retrain).getByRole('radio', { name: 'Default (off)' })).toBeDefined()
  })

  it('greys the features of a Revoked root, and only that app', () => {
    render(
      <PermissionTree
        catalog={CATALOG}
        overrides={{ 'app:viewer': 'revoke' }}
        onChange={() => undefined}
      />,
    )
    expect(screen.getByTestId('permission-row-analytics.faces').getAttribute('data-muted')).toBe(
      'true',
    )
    expect(screen.getByTestId('permission-row-app:viewer').getAttribute('data-muted')).toBeNull()
  })

  it('reports the feature id and the choice on a pick', () => {
    const onChange = vi.fn()
    render(<PermissionTree catalog={CATALOG} overrides={{}} onChange={onChange} />)
    const retrain = screen.getByTestId('permission-row-analytics.retrain')
    fireEvent.click(within(retrain).getByRole('radio', { name: 'Granted' }))
    expect(onChange).toHaveBeenCalledWith('analytics.retrain', 'grant')
  })

  it('greys the features when the role baseline revokes the root, with no override of its own', () => {
    render(
      <PermissionTree
        catalog={CATALOG}
        overrides={{}}
        baseline={{ 'app:viewer': 'revoke' }}
        onChange={() => undefined}
      />,
    )
    expect(screen.getByTestId('permission-row-analytics.faces').getAttribute('data-muted')).toBe(
      'true',
    )
    expect(screen.getByTestId('permission-row-app:viewer').getAttribute('data-muted')).toBeNull()
  })

  it('shows the user-level default from the role baseline', () => {
    render(
      <PermissionTree
        catalog={CATALOG}
        overrides={{}}
        baseline={{ 'analytics.retrain': 'grant' }}
        onChange={() => undefined}
      />,
    )
    const retrain = screen.getByTestId('permission-row-analytics.retrain')
    expect(within(retrain).getByRole('radio', { name: 'Default (on)' })).toBeDefined()
  })
})
