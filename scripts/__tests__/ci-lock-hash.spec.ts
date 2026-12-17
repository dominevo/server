import { describe, expect, it } from 'vitest'
// @ts-expect-error -- a plain .mjs script, no declaration file
import { lockHash } from '../ci/lock-hash.mjs'

const lock = (workspaceVersion: string, depVersion = '1.0.0') => ({
  lockfileVersion: 3,
  packages: {
    '': { name: 'root', version: '9.9.9', workspaces: ['packages/*'] },
    'packages/addon-a': { name: '@x/addon-a', version: workspaceVersion, dependencies: { dep: '^1.0.0' } },
    'node_modules/dep': { version: depVersion, resolved: 'https://r/dep.tgz', integrity: 'sha512-a' },
  },
})

describe('the install key', () => {
  it('does not change when a publish bumps a workspace package version', () => {
    expect(lockHash(lock('0.1.157'))).toBe(lockHash(lock('0.1.156')))
  })

  it('changes when an installed dependency changes', () => {
    expect(lockHash(lock('0.1.156', '1.0.1'))).not.toBe(lockHash(lock('0.1.156')))
  })

  it('changes when a workspace package declares another dependency', () => {
    const a = lock('0.1.156')
    const b = lock('0.1.156')
    b.packages['packages/addon-a'].dependencies = { dep: '^2.0.0' }
    expect(lockHash(b)).not.toBe(lockHash(a))
  })
})
