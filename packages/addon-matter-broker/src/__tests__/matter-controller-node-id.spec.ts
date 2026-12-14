import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ControllerBehavior, Environment, ServerNode } from '@matter/main'
import { setRandomNodeIds } from '../matter-controller-impl.js'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('fabric node id allocation on a real ServerNode (planning#1232)', () => {
  it('setRandomNodeIds flips the controller from sequential to random', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'matter-nodeid-'))
    dirs.push(dir)
    const env = Environment.default
    env.vars.set('storage.path', dir)
    env.vars.set('runtime.signals', false)
    env.vars.set('runtime.exitcode', false)
    const server = await ServerNode.create({ environment: env, id: 'spec-broker' })
    try {
      const read = () => server.act((agent) => agent.get(ControllerBehavior).state.nodeIdAssignment)
      await server.start()
      await setRandomNodeIds(server)
      expect(await read()).toBe('random')
      // Second call: the behaviour already exists, only the explicit state write applies.
      await setRandomNodeIds(server)
      expect(await read()).toBe('random')
    } finally {
      await server.close()
    }
  })
})
