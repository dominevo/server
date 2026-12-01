/**
 * The addon context wraps its event bus in the addon-event gate (planning#855).
 * Pinned through the REAL `ctx.eventBus` of a created context, not the gate class:
 * remove the wrap in `addon-context-factory.ts` and an undeclared kind reaches the hub.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { ServiceBroker } from 'moleculer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defineAddonEvents,
  emitAddonEvent,
  type AddonDeclaration,
  type IScopedLogger,
  type SystemEvent,
} from '@dominevo/types'
import {
  createAddonContext,
  getBrokerEventBus,
  registerEventBusService,
} from '../../moleculer/addon-context-factory.js'

const declared = defineAddonEvents({
  'cooling-off': {
    label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
    group: 'addons',
    payload: z.object({ reason: z.string() }),
  },
})
const undeclared = defineAddonEvents({
  sneaky: {
    label: { key: 'addon:events.sneaky', en: 'Sneaky' },
    group: 'addons',
    payload: z.object({}),
  },
})

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

describe('ctx.eventBus of a created addon context', () => {
  let hub: ServiceBroker
  let agent: ServiceBroker
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-event-gate-'))
  })
  afterEach(async () => {
    await agent.stop()
    await hub.stop()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('lets a declared addon event through and refuses one the addon never declared', async () => {
    hub = new ServiceBroker({ nodeID: 'hub', transporter: 'Fake', logger: false })
    agent = new ServiceBroker({ nodeID: 'agent', transporter: 'Fake', logger: false })
    registerEventBusService(hub)
    registerEventBusService(agent)
    const received: SystemEvent[] = []
    getBrokerEventBus(hub).subscribe({ category: 'addon.event' }, (event) => {
      received.push(event)
    })
    await hub.start()
    await agent.start()

    const declaration: AddonDeclaration = { id: 'matter-broker', entry: './dist/index.js' }
    const ctx = await createAddonContext(agent, declaration, tmpDir, {
      createLogger: () => silentLogger(),
      eventKinds: Object.values(declared),
    })

    emitAddonEvent(ctx.eventBus, undeclared.sneaky, {})
    emitAddonEvent(ctx.eventBus, declared['cooling-off'], { reason: 'overheated' })
    await new Promise((r) => setTimeout(r, 100))

    expect(received).toHaveLength(1)
    expect(received[0]?.data['kind']).toBe('cooling-off')
    expect(received[0]?.source).toMatchObject({ id: 'matter-broker', addonId: 'matter-broker' })
  })
})
