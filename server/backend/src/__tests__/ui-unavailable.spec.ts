import { describe, expect, it } from 'vitest'
import { adminUiUnavailableBody } from '../ui-serving/ui-unavailable.js'

const held = (packageName: string) => ({
  packageName,
  spec: 'latest',
  code: 'no-compatible-version' as const,
  reason: 'latest needs server >=0.1.95, and no registry version fits server 0.1.12',
  serverVersion: '0.1.12',
})

describe('adminUiUnavailableBody', () => {
  it('nothing held: the plain starting message', () => {
    expect(adminUiUnavailableBody([])).toEqual({ error: 'Admin UI is starting' })
  })

  it('admin-ui itself held: the page names it, the wanted version and the reason', () => {
    const body = adminUiUnavailableBody([
      held('@dominevo/addon-admin-ui'),
      held('@dominevo/addon-post-analysis'),
    ])
    expect(body.error).toContain('@dominevo/addon-admin-ui@latest')
    expect(body.error).toContain('no-compatible-version')
    expect(body.error).toContain('>=0.1.95')
    expect(body.error).toContain('@dominevo/addon-post-analysis')
    expect(body.held).toHaveLength(2)
  })

  it('another package held: still starting, but the held packages are named', () => {
    const body = adminUiUnavailableBody([held('@dominevo/addon-post-analysis')])
    expect(body.error).toContain('starting')
    expect(body.error).toContain('@dominevo/addon-post-analysis')
  })
})
