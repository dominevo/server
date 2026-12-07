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

  it('pre-auth: never carries a registry URL or a filesystem path', () => {
    const body = adminUiUnavailableBody([
      {
        ...held('@dominevo/addon-admin-ui'),
        code: 'registry-unreadable',
        reason:
          'fetch https://user:tok@registry.example/@dominevo%2faddon failed (/data/addons/x/y)',
      },
      {
        ...held('@dominevo/addon-pipeline'),
        reason:
          'latest needs >=0.1.95 (read from /data/addons/@dominevo/a/package.json via https://r.example/p)',
      },
    ])
    const text = JSON.stringify(body)
    expect(text).not.toContain('registry.example')
    expect(text).not.toContain('tok@')
    expect(text).not.toContain('/data/addons')
    expect(text).not.toContain('https://')
    expect(text).toContain('>=0.1.95')
  })
})
