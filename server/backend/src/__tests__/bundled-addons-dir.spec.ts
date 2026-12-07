import { describe, expect, it } from 'vitest'
import { resolveBundledAddonsDir } from '../bundled-addons-dir.js'

const CONTAINER = { platform: 'linux', dockerEnvFileExists: true, proc1Cgroup: '0::/' }
const MAC = { platform: 'darwin', dockerEnvFileExists: false, proc1Cgroup: null }

function run(
  env: NodeJS.ProcessEnv,
  probes: typeof CONTAINER | typeof MAC,
): { dir: string | undefined; warnings: string[]; env: NodeJS.ProcessEnv } {
  const warnings: string[] = []
  const dir = resolveBundledAddonsDir({
    env,
    probes: () => probes,
    exists: () => true,
    warn: (l) => warnings.push(l),
  })
  return { dir, warnings, env }
}

describe('resolveBundledAddonsDir', () => {
  it('a container with the variable set ignores it, warns once naming it, and removes it', () => {
    const r = run({ DOMINEVO_BUNDLED_ADDONS_DIR: '/opt/x/node_modules/@dominevo' }, CONTAINER)
    expect(r.dir).toBeUndefined()
    expect(r.warnings).toHaveLength(1)
    expect(r.warnings[0]).toContain('DOMINEVO_BUNDLED_ADDONS_DIR')
    expect(r.warnings[0]).toContain('IGNORED')
    expect(r.env['DOMINEVO_BUNDLED_ADDONS_DIR']).toBeUndefined()
  })

  it('a container that also claims the desktop app is contradictory, so still ignored', () => {
    const r = run(
      { DOMINEVO_BUNDLED_ADDONS_DIR: '/b', DOMINEVO_AGENT_APP_VERSION: '1.0.0' },
      CONTAINER,
    )
    expect(r.dir).toBeUndefined()
    expect(r.warnings).toHaveLength(1)
  })

  it('the desktop runtime honours it and says nothing', () => {
    const r = run({ DOMINEVO_BUNDLED_ADDONS_DIR: '/b', DOMINEVO_AGENT_APP_VERSION: '1.0.0' }, MAC)
    expect(r.dir).toBe('/b')
    expect(r.warnings).toEqual([])
    expect(r.env['DOMINEVO_BUNDLED_ADDONS_DIR']).toBe('/b')
  })

  it('a plain host without the desktop marker ignores it', () => {
    const r = run({ DOMINEVO_BUNDLED_ADDONS_DIR: '/b' }, MAC)
    expect(r.dir).toBeUndefined()
    expect(r.warnings).toHaveLength(1)
  })

  it('unset is silent', () => {
    const r = run({}, CONTAINER)
    expect(r.dir).toBeUndefined()
    expect(r.warnings).toEqual([])
  })
})
