import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertValidWireguardConfig,
  redactSecrets,
  renderWireproxyConfig,
} from '../../egress/wireproxy-config.js'
import {
  sweepStaleWireproxyDirs,
  WireproxySupervisor,
  type SupervisorState,
} from '../../egress/wireproxy-supervisor.js'

const FAKE = fileURLToPath(new URL('./fake-wireproxy.mjs', import.meta.url))
const KEY = `${'A'.repeat(43)}=`
const SECRET = `${'B'.repeat(43)}=`
const logs: string[] = []
const logger = {
  debug: () => undefined,
  info: (m: string) => void logs.push(m),
  warn: (m: string) => void logs.push(m),
  error: (m: string) => void logs.push(m),
}
const material = {
  address: '10.5.0.2/32',
  publicKey: KEY,
  endpoint: '198.51.100.7:51820',
  dns: '1.1.1.1',
  mtu: 1280,
  privateKey: SECRET,
}

let dir: string
let supervisor: WireproxySupervisor | undefined

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'egress-sup-'))
  logs.length = 0
})
afterEach(async () => {
  await supervisor?.stop()
  supervisor = undefined
})

describe('wireproxy config', () => {
  it('refuses a field that could inject a config line', () => {
    expect(() =>
      assertValidWireguardConfig({ ...material, dns: '1.1.1.1\nPrivateKey = x' }),
    ).toThrow(/DNS/)
    expect(() => assertValidWireguardConfig({ ...material, mtu: 99999 })).toThrow(/MTU/)
  })

  it('renders the key only into the config text, and redacts it from any text', () => {
    expect(renderWireproxyConfig(material, 4000)).toContain(`PrivateKey = ${SECRET}`)
    expect(redactSecrets(`failed with ${SECRET}`, [SECRET])).not.toContain(SECRET)
  })
})

describe('WireproxySupervisor', () => {
  it('ends in a terminal failure after the bounded restarts, never an infinite loop', async () => {
    const states: SupervisorState[] = []
    const script = path.join(dir, 'die.mjs')
    await fs.writeFile(script, 'process.exit(1)\n')
    supervisor = new WireproxySupervisor(material, {
      name: 'dies',
      binaryPath: process.execPath,
      binaryArgs: [script],
      tmpRoot: path.join(dir, 'cfg'),
      logger,
      onState: (s) => states.push(s),
      maxRestarts: 2,
      backoffBaseMs: 5,
      backoffCapMs: 10,
      startupTimeoutMs: 2_000,
    })
    await supervisor.start()
    const end = Date.now() + 5_000
    while (!states.some((s) => s.terminal === true) && Date.now() < end)
      await new Promise((r) => setTimeout(r, 20))
    expect(states.some((s) => s.terminal === true)).toBe(true)
    expect(logs.join('\n')).not.toContain(SECRET)
    expect(await fs.readdir(path.join(dir, 'cfg'))).toEqual([])
  })

  it('gives the child only PATH-less env it was handed, never the app environment', async () => {
    process.env['EGRESS_SPEC_SECRET'] = 'leaky'
    const report = path.join(dir, 'env.json')
    const script = path.join(dir, 'env.mjs')
    await fs.writeFile(
      script,
      `import * as fs from 'node:fs'\nfs.writeFileSync(${JSON.stringify(report)}, JSON.stringify(process.env))\nsetTimeout(() => {}, 1000)\n`,
    )
    supervisor = new WireproxySupervisor(material, {
      name: 'env',
      binaryPath: process.execPath,
      binaryArgs: [script],
      tmpRoot: path.join(dir, 'cfg'),
      logger,
      onState: () => undefined,
      env: { ONLY: 'this' },
      maxRestarts: 0,
      startupTimeoutMs: 600,
      probe: async () => false,
    })
    await supervisor.start()
    await supervisor.stop()
    const seen = JSON.parse(await fs.readFile(report, 'utf8')) as Record<string, string>
    expect(seen['ONLY']).toBe('this')
    expect(seen['EGRESS_SPEC_SECRET']).toBeUndefined()
    delete process.env['EGRESS_SPEC_SECRET']
  })

  it('comes up on a real SOCKS answer and the config is gone by then', async () => {
    const states: SupervisorState[] = []
    supervisor = new WireproxySupervisor(material, {
      name: 'ok',
      binaryPath: process.execPath,
      binaryArgs: [FAKE],
      tmpRoot: path.join(dir, 'cfg'),
      logger,
      onState: (s) => states.push(s),
      readyConfirmMs: 10,
      healthIntervalMs: 60_000,
    })
    expect(await supervisor.start()).toEqual({ ready: true })
    expect(supervisor.port).toBeGreaterThan(0)
    expect(await fs.readdir(path.join(dir, 'cfg'))).toEqual([])
  })
})

describe('sweepStaleWireproxyDirs', () => {
  it('removes a config directory a crashed run left behind, and nothing else', async () => {
    const root = path.join(dir, 'cfg')
    const stale = path.join(root, 'wp-abc123')
    const other = path.join(root, 'keep-me')
    await fs.mkdir(stale, { recursive: true })
    await fs.writeFile(path.join(stale, 'wp.conf'), `PrivateKey = ${SECRET}`)
    await fs.mkdir(other)
    expect(await sweepStaleWireproxyDirs(root, { minAgeMs: 0 })).toBe(1)
    expect(await fs.readdir(root)).toEqual(['keep-me'])
  })
})
