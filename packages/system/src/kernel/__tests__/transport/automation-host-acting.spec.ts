/**
 * The automation host calls as each core block it hosts (D1339): its stamp, and the actor of a
 * device command, are those a block with a process of its own would carry. No other runner may, and
 * the host may act as nothing but a core block.
 */

import type { DeviceCommandObservation } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { CapCallInput } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'

const BLOCK = 'core-block-a1'

const open: { close: () => Promise<void> }[] = []
afterEach(async () => {
  for (const o of open.splice(0)) await o.close()
})

async function connect(childId: string) {
  const usage: string[] = []
  /** What the host answers an apply with; an array of ids it then runs. */
  let answer: (ids: readonly string[]) => Promise<unknown> = async (ids) => ({
    acted: true,
    blocks: [],
    runningBlockIds: ids,
  })
  const calls: CapCallInput[] = []
  const commands: DeviceCommandObservation[] = []
  const nodeId = `hub-${childId}`
  const registry = new LocalChildRegistry({
    server: createLocalTransport().createServer(nodeId),
    resolveChildIdForAddon: (addonId) => addonId,
    commandObserver: (obs) => commands.push(obs),
    capUsageObserver: (record) => usage.push(record.callerAddonId),
    onUnownedCall: async (input) => {
      calls.push(input)
      return { ok: true }
    },
  })
  registry.onReadinessSnapshotRequest(() => [])
  await registry.start()
  const client = new LocalChildClient({
    nodeId,
    childId,
    caps: [],
    dispatch: async (input) => {
      const args: unknown = input.args
      const blocks: unknown =
        typeof args === 'object' && args !== null ? Reflect.get(args, 'blocks') : []
      const ids = Array.isArray(blocks)
        ? blocks.map((b: unknown) => String(Reflect.get(Object(b), 'id')))
        : []
      return answer(ids)
    },
  })
  await client.start()
  open.push(client, registry)
  const apply = (ids: readonly string[], callerAddonId = 'core-blocks') =>
    registry.callCapOnChild(childId, {
      capName: 'automation-host',
      method: 'applyBlocks',
      args: { blocks: ids.map((id) => ({ id })) },
      callerAddonId,
    })
  const answering = (next: typeof answer): void => {
    answer = next
  }
  return { client, calls, commands, usage, apply, answering }
}

const report = { capName: 'core-blocks', method: 'reportAutomationRun', args: {} }

describe('the automation host acting as a core block', () => {
  it('stamps a run report with the block, as its own process would', async () => {
    const { client, calls, apply, usage } = await connect('automation-host')
    await apply(['a1'])
    await client.callOut({ ...report, actingAddonId: BLOCK })
    expect(calls[0]?.callerAddonId).toBe(BLOCK)
    // Cap usage names the block too, not only the host.
    expect(usage).toEqual([BLOCK])
  })

  it('names the block as the actor of a device command', async () => {
    const { client, commands, apply } = await connect('automation-host')
    await apply(['a1'])
    await client.callOut({
      capName: 'switch',
      method: 'setState',
      args: { deviceId: 7, on: true },
      actingAddonId: BLOCK,
    })
    expect(commands[0]?.actor).toMatchObject({ kind: 'addon', addonId: BLOCK })
  })

  it('acts only as a block the host was given and still runs', async () => {
    const { client, calls, apply } = await connect('automation-host')
    const act = () => client.callOut({ ...report, actingAddonId: BLOCK })
    await expect(act()).rejects.toThrow(/acting-addon-not-hosted/)
    await apply(['b2'])
    await expect(act()).rejects.toThrow(/acting-addon-not-hosted/)
    await apply(['a1'], 'somebody-else')
    await expect(act()).rejects.toThrow(/acting-addon-not-hosted/)
    await apply(['a1'])
    await act()
    await apply([])
    await expect(act()).rejects.toThrow(/acting-addon-not-hosted/)
    expect(calls).toHaveLength(1)
  })

  it('may act as a block while the apply that starts it is in flight', async () => {
    const { client, calls, apply, answering } = await connect('automation-host')
    answering(async (ids) => {
      await client.callOut({ ...report, actingAddonId: BLOCK })
      return { acted: true, blocks: [], runningBlockIds: ids }
    })
    await apply(['a1'])
    expect(calls).toHaveLength(1)
  })

  it('refuses the host acting as anything that is not a core block', async () => {
    const { client, calls, apply } = await connect('automation-host')
    await apply(['a1'])
    await expect(client.callOut({ ...report, actingAddonId: 'device-manager' })).rejects.toThrow(
      /acting-addon-not-hosted/,
    )
    expect(calls).toEqual([])
  })

  it('refuses any other runner acting as a core block', async () => {
    const { client, calls } = await connect('ml')
    await expect(client.callOut({ ...report, actingAddonId: BLOCK })).rejects.toThrow(
      /acting-addon-not-hosted/,
    )
    expect(calls).toEqual([])
  })
})
