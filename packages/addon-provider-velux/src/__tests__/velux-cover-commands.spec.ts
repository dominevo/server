/**
 * A cover command the provider executes is on the record, tagged with the device (planning#1312):
 * an operator closing a window through an exporter saw the exporter's lines on Device details
 * and nothing from the provider that actually drove the actuator.
 *
 * Disarm: drop the logging from `runCommand` and every row here fails.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { VeluxCoverDevice } from '../devices/velux-cover-device.js'
import type { VeluxGatewayClient, VeluxNode } from '../velux-client-contract.js'
import { VeluxClientRegistry } from '../velux-client-registry.js'
import { veluxGateways } from '../velux-node-resolver.js'
import { RecordingLogger } from './recording-logger.js'

const DEVICE_ID = 5386
const NODE: VeluxNode = {
  nodeId: 3,
  serial: 'aabbccddeeff0011',
  name: 'Bathroom window',
  position: 40,
  targetPosition: 40,
  moving: false,
  coverClass: 'window',
  online: true,
  rainSensor: false,
  raining: false,
}

class StubClient implements VeluxGatewayClient {
  readonly sent: string[] = []
  failWith: Error | null = null
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  listNodes(): readonly VeluxNode[] {
    return [NODE]
  }
  async readVersion(): Promise<string> {
    return '0.2.0.0.71.0'
  }
  async reboot(): Promise<void> {}
  private async drive(what: string): Promise<void> {
    if (this.failWith !== null) throw this.failWith
    this.sent.push(what)
  }
  open = (nodeId: number) => this.drive(`open ${nodeId}`)
  close = (nodeId: number) => this.drive(`close ${nodeId}`)
  stop = (nodeId: number) => this.drive(`stop ${nodeId}`)
  setPosition = (nodeId: number, position: number) =>
    this.drive(`setPosition ${nodeId} ${position}`)
  onNodeChanged(): () => void {
    return () => undefined
  }
  onDisconnected(): () => void {
    return () => undefined
  }
}

interface CoverCommands {
  open(input: object): Promise<void>
  close(input: object): Promise<void>
  stop(input: object): Promise<void>
  setPosition(input: { position: number }): Promise<void>
  setTiltPosition(input: object): Promise<void>
}

/** The kernel's DeviceContext is far wider than the device reads: the one documented spec boundary. */
function makeDevice(logger: RecordingLogger): {
  device: VeluxCoverDevice
  commands: CoverCommands
} {
  let runtime: IDeviceRuntimeState | null = null
  let commands: CoverCommands | null = null
  const ctx = {
    id: DEVICE_ID,
    stableId: 'stub:5386',
    parentDeviceId: null,
    deviceMeta: {
      id: DEVICE_ID,
      stableId: 'stub:5386',
      addonId: 'stub',
      type: DeviceType.Cover,
      name: 'Cover',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { integrationId: 'int-1', system: 'velux', nodeId: 3, serial: NODE.serial },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: CoverCommands) => {
      commands = provider
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: {},
  } as unknown as DeviceContext
  const device = new VeluxCoverDevice(ctx)
  if (commands === null) throw new Error('the cover cap was not registered')
  return { device, commands }
}

async function liveGateway(): Promise<StubClient> {
  const client = new StubClient()
  const registry = new VeluxClientRegistry(new RecordingLogger(), { makeClient: () => client })
  await registry.upsert('int-1', 'KLF', { host: '10.0.0.5', password: 'x' })
  return client
}

afterEach(() => {
  veluxGateways.clear()
})

describe('a velux cover command', () => {
  it('is logged with the device tag, the node and the position, once it was sent', async () => {
    const client = await liveGateway()
    const logger = new RecordingLogger()
    const { commands } = makeDevice(logger)
    await commands.setPosition({ position: 0 })
    expect(client.sent).toEqual(['setPosition 3 0'])
    const line = logger.lines.find((l) => l.message.startsWith('velux cover: setPosition'))
    expect(line?.level).toBe('info')
    expect(line?.tags).toMatchObject({ deviceId: DEVICE_ID })
    expect(line?.extras?.meta).toMatchObject({ nodeId: 3, position: 0 })
  })

  it('logs open, close and stop the same way', async () => {
    await liveGateway()
    const logger = new RecordingLogger()
    const { commands } = makeDevice(logger)
    await commands.open({})
    await commands.close({})
    await commands.stop({})
    const messages = logger.lines.map((l) => l.message)
    for (const name of ['open', 'close', 'stop']) {
      expect(messages.some((m) => m.includes(`velux cover: ${name}`))).toBe(true)
    }
    expect(
      logger.lines
        .filter((l) => l.message.startsWith('velux cover:'))
        .every((l) => l.tags.deviceId === DEVICE_ID),
    ).toBe(true)
  })

  it('a refused command is a warning with the reason, and still fails the call', async () => {
    const client = await liveGateway()
    client.failWith = new Error('gateway busy')
    const logger = new RecordingLogger()
    const { commands } = makeDevice(logger)
    await expect(commands.close({})).rejects.toThrow('gateway busy')
    const line = logger.lines.find((l) => l.message.startsWith('velux cover: close'))
    expect(line?.level).toBe('warn')
    expect(line?.tags).toMatchObject({ deviceId: DEVICE_ID })
    expect(line?.extras?.meta).toMatchObject({ error: 'gateway busy' })
  })

  it('no live gateway session is a warning too, never silence', async () => {
    const logger = new RecordingLogger()
    const { commands } = makeDevice(logger)
    await expect(commands.open({})).rejects.toThrow('no live gateway session')
    const line = logger.lines.find((l) => l.message.startsWith('velux cover: open'))
    expect(line?.level).toBe('warn')
    expect(line?.tags).toMatchObject({ deviceId: DEVICE_ID })
  })

  it('the unsupported tilt is on the record too', async () => {
    await liveGateway()
    const logger = new RecordingLogger()
    const { commands } = makeDevice(logger)
    await expect(commands.setTiltPosition({})).rejects.toThrow('does not support tilt')
    const line = logger.lines.find((l) => l.message.startsWith('velux cover: setTiltPosition'))
    expect(line?.level).toBe('warn')
    expect(line?.tags).toMatchObject({ deviceId: DEVICE_ID })
  })
})
