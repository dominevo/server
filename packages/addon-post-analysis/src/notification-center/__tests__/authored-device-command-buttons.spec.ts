/**
 * Buttons a caller OUTSIDE a rule asks for (an automation's notify step),
 * through `notification-rules.mintDeviceCommandButtons`: the same token plane
 * and the same `device-command` grant a rule delivery uses (D47, D1155).
 */

import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../action-plane.js'
import { buildActionUrl } from '../action-token.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const VM_ID = 5856
const RESTART = {
  id: 'button-1',
  label: 'Riavvia VM CCU',
  deviceId: VM_ID,
  actionId: 'workload.restart',
}

interface Call {
  readonly deviceId: number
  readonly cap: string
  readonly method: string
  readonly args: Readonly<Record<string, unknown>>
}

const centers: NotificationCenter[] = []

/** A real response whose writes are kept instead of sent. */
class CapturingResponse extends ServerResponse {
  body = ''
  override writeHead(): this {
    return this
  }
  override end(chunk?: unknown): this {
    this.body = typeof chunk === 'string' ? chunk : ''
    return this
  }
}

function requestOf(url: string): IncomingMessage {
  const req = new IncomingMessage(new Socket())
  req.url = url
  req.method = 'POST'
  return req
}

async function tap(plane: NcActionPlane, url: string): Promise<CapturingResponse> {
  const res = new CapturingResponse(requestOf('/'))
  await plane.handler(requestOf(url), res)
  return res
}

async function makeHarness(
  options: {
    readonly maxActions?: number
    readonly publicUrl?: boolean
    readonly actuator?: boolean
  } = {},
) {
  const world = makeNcRecords()
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'zentik',
      enabled: true,
      ...(options.maxActions === undefined ? {} : { maxActions: options.maxActions }),
    },
  ]
  const actuated: Call[] = []
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => targets,
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      publicUrlBase: async () => BASE,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    readNodeDirectory: async () => ({
      nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
      complete: true,
    }),
    readRunnerStates: { coreBlocks: async () => [], nodeAddons: async () => [] },
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    alertReconcileIntervalMs: 3_600_000,
    mintActionUrl: async ({ id, expMs }) =>
      options.publicUrl === false
        ? null
        : buildActionUrl({ baseUrl: BASE, routePrefix: ROUTE_PREFIX, id, secret: SECRET, expMs }),
    ...(options.actuator === false
      ? {}
      : {
          actuate: async (call: Call) => {
            actuated.push({
              deviceId: call.deviceId,
              cap: call.cap,
              method: call.method,
              args: call.args,
            })
          },
        }),
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  const plane = new NcActionPlane({
    registry: center.actionTokenRegistry,
    secret: SECRET,
    logger: makeSilentLogger(),
    run: (grant) => center.runGrantedAction(grant),
  })
  const mint = (buttons: readonly (typeof RESTART)[]) =>
    center.buildProvider().mintDeviceCommandButtons({ targetId: 'target-1', buttons: [...buttons] })
  return { actuated, plane, mint }
}

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

describe('an authored device-command button', () => {
  it('one tap runs the vocabulary action on the device it named, once', async () => {
    const h = await makeHarness()
    const minted = await h.mint([RESTART])
    expect(minted.dropped).toEqual([])
    expect(minted.actions).toHaveLength(1)
    const button = minted.actions[0]
    expect(button).toMatchObject({ id: 'button-1', label: 'Riavvia VM CCU', mode: 'background' })

    const url = (button?.url ?? '').slice(BASE.length)
    expect(url.startsWith(ROUTE_PREFIX)).toBe(true)
    const first = await tap(h.plane, url)
    expect(first.body).toContain('Done')
    expect(h.actuated).toEqual([{ deviceId: VM_ID, cap: 'workload', method: 'restart', args: {} }])
    const second = await tap(h.plane, url)
    expect(second.body).toContain('Already done')
    expect(h.actuated).toHaveLength(1)
  })

  it('gives each button its own token', async () => {
    const h = await makeHarness()
    const minted = await h.mint([
      RESTART,
      { ...RESTART, id: 'button-2', label: 'Stop', actionId: 'workload.stop' },
    ])
    const [a, b] = minted.actions
    expect(a?.url).not.toBe(b?.url)
    await tap(h.plane, (b?.url ?? '').slice(BASE.length))
    expect(h.actuated.map((c) => c.method)).toEqual(['stop'])
  })

  it('drops, with the reason, a button no tap could run', async () => {
    const h = await makeHarness()
    const minted = await h.mint([
      { ...RESTART, actionId: 'workload.explode' },
      { ...RESTART, id: 'button-2', actionId: 'cover.position' },
      { ...RESTART, id: 'button-3' },
    ])
    expect(minted.dropped).toEqual([
      { id: 'button-1', reason: 'unknown-action' },
      { id: 'button-2', reason: 'action-needs-values' },
    ])
    expect(minted.actions.map((a) => a.id)).toEqual(['button-3'])
  })

  it('mints nothing for a target that shows no buttons', async () => {
    const h = await makeHarness({ maxActions: 0 })
    expect(await h.mint([RESTART])).toEqual({
      actions: [],
      dropped: [{ id: 'button-1', reason: 'link-only-target' }],
    })
  })

  it('mints nothing without a public address or an actuator', async () => {
    const noUrl = await makeHarness({ publicUrl: false })
    expect((await noUrl.mint([RESTART])).dropped).toEqual([
      { id: 'button-1', reason: 'no-public-url' },
    ])
    const noActuator = await makeHarness({ actuator: false })
    expect((await noActuator.mint([RESTART])).dropped).toEqual([
      { id: 'button-1', reason: 'no-actuator' },
    ])
  })
})
