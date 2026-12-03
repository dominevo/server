/**
 * brokerTransportLink — hub-forward fallback for an agent's MAIN process
 * (planning#858).
 *
 * An in-process addon on an agent has no UDS parent, so a cap served only by
 * the hub used to fall to `<cap>.<cap>.<method>` ("Service ... is not found").
 * With `hubForward` on a non-hub node:
 *  - a cap the hub ALWAYS owns is forwarded at once to `$hub-cap-fwd`;
 *  - any other cap keeps the normal discovery wait (a late service is called
 *    locally) and is forwarded only when that wait expires empty.
 * The calling addon is stamped as `callerAddonId`.
 */
import { createTRPCUntypedClient } from '@trpc/client'
import { ServiceBroker } from 'moleculer'
import { afterEach, describe, expect, it } from 'vitest'
import { brokerTransportLink, type BrokerTransportLinkOptions } from '../../moleculer/trpc-links.js'
import { HUB_CAP_FWD_SERVICE } from '../../transport/hub-cap-forward.js'

const HUB_OWNED = new Set(['integrations', 'records'])
const isHubOwnedCap = (capName: string): boolean => HUB_OWNED.has(capName)

const brokers: ServiceBroker[] = []

interface Harness {
  readonly broker: ServiceBroker
  readonly forwarded: unknown[]
}

async function harness(): Promise<Harness> {
  const broker = new ServiceBroker({ nodeID: 'agent-1', logger: false })
  brokers.push(broker)
  const forwarded: unknown[] = []
  broker.createService({
    name: HUB_CAP_FWD_SERVICE,
    actions: {
      forward: (ctx: { params: unknown }): string => {
        forwarded.push(ctx.params)
        return 'from-hub'
      },
    },
  })
  await broker.start()
  return { broker, forwarded }
}

function client(broker: ServiceBroker, options: BrokerTransportLinkOptions | undefined) {
  return createTRPCUntypedClient({
    links: [brokerTransportLink(broker, undefined, undefined, options)],
  })
}

const FWD = {
  localNodeId: 'agent-1',
  callerAddonId: 'local-network',
  isHubOwnedCap,
  settled: (): Promise<void> => Promise.resolve(),
}

afterEach(async () => {
  await Promise.all(brokers.splice(0).map((b) => b.stop()))
})

describe('brokerTransportLink — hubForward', () => {
  it('forwards a hub-owned cap at once, stamping the caller and lifting deviceId', async () => {
    const { broker, forwarded } = await harness()
    const started = Date.now()
    const out = await client(broker, { hubForward: FWD }).query('integrations.listByAddon', {
      addonId: 'x',
      deviceId: 7,
    })
    expect(out).toBe('from-hub')
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(forwarded).toEqual([
      {
        capName: 'integrations',
        method: 'listByAddon',
        args: { addonId: 'x', deviceId: 7 },
        deviceId: 7,
        callerAddonId: 'local-network',
      },
    ])
  })

  it('forwards records.declareKinds at once (no discovery wait)', async () => {
    const { broker, forwarded } = await harness()
    const started = Date.now()
    await client(broker, { hubForward: FWD }).query('records.declareKinds', { kinds: ['a'] })
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(forwarded).toHaveLength(1)
  })

  it('forwards any other cap only after the discovery wait expires empty', async () => {
    const { broker, forwarded } = await harness()
    const started = Date.now()
    await client(broker, { discoveryTimeoutMs: 400, hubForward: FWD }).query('widgets.doIt', {
      kinds: ['a'],
    })
    expect(Date.now() - started).toBeGreaterThanOrEqual(350)
    expect(forwarded).toHaveLength(1)
  })

  it('a service that registers during the wait is called locally, not forwarded', async () => {
    const { broker, forwarded } = await harness()
    const localCalls: unknown[] = []
    setTimeout(() => {
      void broker.createService({
        name: 'widgets-svc',
        actions: {
          'widgets.doIt': (ctx: { params: unknown }): string => {
            localCalls.push(ctx.params)
            return 'local'
          },
        },
      })
    }, 200)
    const out = await client(broker, { discoveryTimeoutMs: 2_000, hubForward: FWD }).query(
      'widgets.doIt',
      { kinds: ['a'] },
    )
    expect(out).toBe('local')
    expect(localCalls).toHaveLength(1)
    expect(forwarded).toHaveLength(0)
  })

  it('a stamped forward waits for the registration ack: nothing goes out before settled resolves', async () => {
    const { broker, forwarded } = await harness()
    let ack: () => void = () => undefined
    const settled = new Promise<void>((resolve) => {
      ack = resolve
    })
    const call = client(broker, { hubForward: { ...FWD, settled: () => settled } }).query(
      'records.declareKinds',
      { kinds: ['a'] },
    )
    await new Promise((r) => setTimeout(r, 150))
    expect(forwarded).toHaveLength(0)
    ack()
    await expect(call).resolves.toBe('from-hub')
    expect(forwarded).toHaveLength(1)
  })

  it('a registration that never settles delays the forward by the budget only, then warns and sends', async () => {
    const { broker, forwarded } = await harness()
    let unsettled = 0
    const started = Date.now()
    const out = await client(broker, {
      hubForward: {
        ...FWD,
        settled: () => new Promise<void>(() => undefined),
        settleBudgetMs: 200,
        onUnsettled: () => {
          unsettled += 1
        },
      },
    }).query('records.declareKinds', { kinds: ['a'] })
    expect(out).toBe('from-hub')
    expect(Date.now() - started).toBeGreaterThanOrEqual(180)
    expect(unsettled).toBe(1)
    expect(forwarded).toHaveLength(1)
  })

  it('on the hub the old fallback is unchanged', async () => {
    const { broker, forwarded } = await harness()
    await expect(
      client(broker, {
        discoveryTimeoutMs: 100,
        hubForward: { ...FWD, localNodeId: 'hub' },
      }).query('integrations.listByAddon', {}),
    ).rejects.toThrow(/not found/i)
    expect(forwarded).toHaveLength(0)
  })

  it('without the option the old fallback is unchanged', async () => {
    const { broker, forwarded } = await harness()
    await expect(
      client(broker, { discoveryTimeoutMs: 100 }).query('widgets.doIt', {}),
    ).rejects.toThrow(/not found/i)
    expect(forwarded).toHaveLength(0)
  })
})
