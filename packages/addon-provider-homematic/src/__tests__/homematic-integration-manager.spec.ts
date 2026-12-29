import { EventEmitter } from 'node:events'
import type { HomematicEventMap } from 'nodehomematic'
import { it, expect, vi } from 'vitest'
import { HmIntegrationManager } from '../homematic-integration-manager.js'

function fakeFacade() {
  const events = new EventEmitter()
  return {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    devices: vi.fn().mockReturnValue([{ address: 'ABC123', name: 'Lampada' }]),
    on: <K extends keyof HomematicEventMap>(
      name: K,
      listener: (payload: HomematicEventMap[K]) => void,
    ) => {
      events.on(name, listener)
      return () => void events.off(name, listener)
    },
    emit: <K extends keyof HomematicEventMap>(name: K, payload: HomematicEventMap[K]) =>
      void events.emit(name, payload),
  }
}

const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}
const CONN = {
  host: 'h',
  enableHmipRf: true,
  enableBidcosRf: false,
  enableGroups: true,
  enableBidcosWired: false,
  username: '',
  password: '',
  callbackHost: '',
  callbackPort: 2128,
  tls: false,
}

it('starts the facade and reports connected, fires onConnected', async () => {
  const facade = fakeFacade()
  const onConnected = vi.fn()
  const mgr = new HmIntegrationManager({
    id: 'hm_001',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected,
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  // The real nodehomematic library emits state: 'CONNECTED' (uppercase).
  facade.emit('connection', { interfaceId: 'HmIP-RF', state: 'CONNECTED' })
  expect(facade.start).toHaveBeenCalled()
  expect(mgr.getInfo().status).toBe('connected')
  expect(onConnected).toHaveBeenCalledWith('hm_001')
  expect(mgr.facade).toBe(facade)
})

/**
 * An interface that is up when the start resolves gets no `connection` event, so the resolved
 * start is the proof: the library rejects it only when no interface answers.
 */
it('reports connected after a successful start even if the facade never emits `connection`', async () => {
  const facade = fakeFacade()
  const onConnected = vi.fn()
  const mgr = new HmIntegrationManager({
    id: 'hm_001',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected,
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  expect(mgr.getInfo().status).toBe('connected')
  expect(onConnected).toHaveBeenCalledWith('hm_001')
})

it('stop() disposes the facade and nulls it', async () => {
  const facade = fakeFacade()
  const mgr = new HmIntegrationManager({
    id: 'hm_001',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  await mgr.stop()
  expect(facade.stop).toHaveBeenCalled()
  expect(mgr.facade).toBeNull()
})

it('getInfo reports kind homematic and the host in info', async () => {
  const facade = fakeFacade()
  const mgr = new HmIntegrationManager({
    id: 'hm_002',
    name: 'Studio',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  const info = mgr.getInfo()
  expect(info.kind).toBe('homematic')
  expect(info.id).toBe('hm_002')
  expect((info.info as { host?: string }).host).toBe('h')
})

it('tells the devices that mirror the session about every state change', async () => {
  const facade = fakeFacade()
  const onStateChanged = vi.fn()
  const mgr = new HmIntegrationManager({
    id: 'int-1',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
    onStateChanged,
  })
  await mgr.start()
  expect(onStateChanged).toHaveBeenCalledTimes(1)
  facade.emit('connection', { interfaceId: 'central-HmIP-RF', state: 'DISCONNECTED' })
  expect(mgr.getInfo().status).toBe('connected')
  expect(onStateChanged).toHaveBeenCalledTimes(2)
  facade.emit('connection', { interfaceId: 'central-VirtualDevices', state: 'DISCONNECTED' })
  expect(mgr.getInfo().status).toBe('disconnected')
  expect(onStateChanged).toHaveBeenCalledTimes(3)
  facade.emit('error', new Error('ECONNRESET'))
  expect(mgr.getInfo().status).toBe('error')
  expect(mgr.getInfo().error).toBe('ECONNRESET')
  expect(onStateChanged).toHaveBeenCalledTimes(4)
  await mgr.stop()
  expect(onStateChanged).toHaveBeenCalledTimes(5)
})

it('applyConnection rebuilds the facade from the NEW connection', async () => {
  const seen: string[] = []
  const mgr = new HmIntegrationManager({
    id: 'int-1',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: (config) => {
      seen.push(config.host)
      return fakeFacade()
    },
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  await mgr.applyConnection({ ...CONN, host: 'other-host' })
  expect(seen).toEqual(['h', 'other-host'])
  expect(mgr.getConnection().host).toBe('other-host')
})

it('warns once, tagged with the integration, when the CCU returned no device names', async () => {
  const facade = fakeFacade()
  facade.devices.mockReturnValue([{ address: 'ABC123' }, { address: 'DEF456' }])
  const warn = vi.fn()
  const mgr = new HmIntegrationManager({
    id: 'hm_names',
    name: 'Casa',
    connection: { ...CONN, username: 'Admin' },
    logger: { ...logger, warn },
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  const call = warn.mock.calls.find((c) => String(c[0]).includes('names unavailable'))
  expect(call?.[1]).toMatchObject({ tags: { integrationId: 'hm_names' } })
  expect(call?.[1]?.meta).toMatchObject({ credentialsSet: true, devices: 2 })
  expect(mgr.getInfo().info).toMatchObject({ namesAvailable: false })
})

it('does not warn when the devices carry names', async () => {
  const facade = fakeFacade()
  const warn = vi.fn()
  const mgr = new HmIntegrationManager({
    id: 'hm_named',
    name: 'Casa',
    connection: CONN,
    logger: { ...logger, warn },
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  expect(warn.mock.calls.some((c) => String(c[0]).includes('names unavailable'))).toBe(false)
  expect(mgr.getInfo().info).toMatchObject({ namesAvailable: true })
})

it('counts the devices of an interface that answers only later', async () => {
  const facade = fakeFacade()
  const mgr = new HmIntegrationManager({
    id: 'int-1',
    name: 'Casa',
    connection: CONN,
    logger,
    makeFacade: () => facade,
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  })
  await mgr.start()
  expect(mgr.getInfo().info).toMatchObject({ deviceCount: 1 })
  facade.emit('deviceAdded', { device: 'DEF456' })
  facade.emit('deviceAdded', { device: 'ABC123' })
  expect(mgr.getInfo().info).toMatchObject({ deviceCount: 2 })
  facade.emit('deviceRemoved', { device: 'ABC123' })
  expect(mgr.getInfo().info).toMatchObject({ deviceCount: 1 })
})
