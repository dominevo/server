/**
 * planning#1449: a runner that starts while its addon folder is being replaced
 * died once with ENOENT on its package.json and was respawned as a crash.
 * The start waits on the swap of its OWN package; another package's swap does
 * not hold it; a swap that ends (failed or not) releases it; the list reports
 * the runner as updating meanwhile.
 */
import type * as cp from 'node:child_process'
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AddonSwapGate } from '../../addon-swap-gate.js'
import { createProcessService, type ProcessInfo } from '../../moleculer/process-service.js'
import { inertProcessGroups } from './inert-process-groups.js'

interface FakeChild extends EventEmitter {
  pid: number
  stdout: EventEmitter
  stderr: EventEmitter
  kill: (sig?: string) => boolean
  exitCode: number | null
  signalCode: string | null
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('process-service: a runner start waits on the swap of its own package', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-swap-'))
  const spawned: FakeChild[] = []
  let pid = 70_000
  const fakeSpawn = (): cp.ChildProcess => {
    const ee = new EventEmitter() as FakeChild
    ee.pid = ++pid
    ee.stdout = new EventEmitter()
    ee.stderr = new EventEmitter()
    ee.exitCode = null
    ee.signalCode = null
    ee.kill = () => true
    spawned.push(ee)
    return ee as unknown as cp.ChildProcess
  }
  const gate = new AddonSwapGate()
  const broker = new ServiceBroker({ nodeID: 'hub-swap', transporter: 'Fake', logger: false })

  beforeAll(async () => {
    broker.createService(
      createProcessService('hub-swap', tmpDir, {
        spawnFn: fakeSpawn,
        processGroups: inertProcessGroups,
        swapGate: gate,
      }),
    )
    await broker.start()
  })
  afterAll(async () => {
    await broker.stop()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('holds the spawn while the package folder is being swapped, then starts it', async () => {
    const dir = '/addons/@scope/addon-a'
    const ticket = gate.begin(dir)
    const before = spawned.length
    let done = false
    const call = broker
      .call('$process.spawnRunner', { runnerId: 'a', addons: [{ addonId: 'a', addonDir: dir }] })
      .then(() => {
        done = true
      })
    await settle()
    await settle()
    expect(spawned.length).toBe(before)
    expect(done).toBe(false)
    ticket.end()
    await call
    expect(spawned.length).toBe(before + 1)
  })

  it('does not hold a runner for the swap of another package', async () => {
    const ticket = gate.begin('/addons/@scope/addon-other')
    const before = spawned.length
    await broker.call('$process.spawnRunner', {
      runnerId: 'b',
      addons: [{ addonId: 'b', addonDir: '/addons/@scope/addon-b' }],
    })
    expect(spawned.length).toBe(before + 1)
    ticket.end()
  })

  it('lists a runner as updating while its folder is swapped', async () => {
    const dir = '/addons/@scope/addon-b'
    const ticket = gate.begin(dir)
    const during: readonly ProcessInfo[] = await broker.call('$process.list')
    ticket.end()
    const after: readonly ProcessInfo[] = await broker.call('$process.list')
    expect(during.find((p) => p.name === 'b')?.updating).toBe(true)
    expect(after.find((p) => p.name === 'b')?.updating).toBeUndefined()
  })
})
