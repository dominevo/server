import { afterEach, describe, expect, it } from 'vitest'
import { deviceAdminLinkCapability, type InferNativeProvider } from '@dominevo/types'
import { EspContainerDevice } from '../devices/esp-container-device.js'
import { espLinkHub } from '../esphome-link-hub.js'
import { type LogLine, makeCtx } from './fake-ctx.js'
import { BOARD_INFO, FakeLink } from './fake-link.js'

const BROKER = 'esp_admin_link_test'

type AdminLinkProvider = InferNativeProvider<typeof deviceAdminLinkCapability>

function adminLink(
  logs: LogLine[] = [],
  stored: Record<string, unknown> = {},
): {
  provider: AdminLinkProvider
  id: number
  device: EspContainerDevice
} {
  const { ctx, providers } = makeCtx(
    {
      brokerId: BROKER,
      system: 'esphome',
      integrationId: 'int-1',
      noisePsk: 'sekret-psk',
      ...stored,
    },
    { logs },
  )
  const device = new EspContainerDevice(ctx)
  const provider = providers.get(deviceAdminLinkCapability.name)
  if (provider === undefined) throw new Error('device-admin-link was not registered')
  // The one documented boundary: the fake context stores providers untyped.
  return { provider: provider as AdminLinkProvider, id: device.id, device }
}

function attach(info: Partial<typeof BOARD_INFO>): void {
  const link = new FakeLink([])
  link.boardInfo = { ...BOARD_INFO, ...info }
  espLinkHub.attach(BROKER, link)
}

afterEach(() => espLinkHub.clear())

describe('EspContainerDevice device-admin-link', () => {
  it('links to the board host and its web_server port, not the native API port', async () => {
    attach({ host: '192.0.2.44', webserverPort: 8080 })
    const { provider, id } = adminLink()
    const link = await provider.getAdminLink({ deviceId: id })
    expect(link).toMatchObject({
      url: 'http://192.0.2.44:8080/',
      label: 'Web UI',
      target: 'device',
    })
    expect(link?.url).not.toContain('6053')
  })

  it('omits the port for the http default', async () => {
    attach({ host: '192.0.2.44', webserverPort: 80 })
    const { provider, id } = adminLink()
    expect((await provider.getAdminLink({ deviceId: id }))?.url).toBe('http://192.0.2.44/')
  })

  it('answers null, with a tagged debug line, when the board runs no web_server', async () => {
    attach({ webserverPort: 0 })
    const logs: LogLine[] = []
    const { provider, id } = adminLink(logs)
    expect(await provider.getAdminLink({ deviceId: id })).toBeNull()
    expect(
      logs.some(
        (l) => l.level === 'debug' && JSON.stringify(l.extras).includes(`"deviceId":${id}`),
      ),
    ).toBe(true)
  })

  it('answers null when the board is not connected', async () => {
    const { provider, id } = adminLink()
    expect(await provider.getAdminLink({ deviceId: id })).toBeNull()
  })

  it('carries no credentials in the URL', async () => {
    attach({ webserverPort: 8080 })
    const { provider, id } = adminLink()
    const url = (await provider.getAdminLink({ deviceId: id }))?.url ?? ''
    expect(url).not.toMatch(/sekret|@|psk|password/i)
  })
})

describe('EspContainerDevice device-admin-link while the board is offline', () => {
  it('uses the last known address and web_server port', async () => {
    const { provider, id } = adminLink([], { lastAddress: '192.0.2.44', webServerPort: 8080 })
    expect((await provider.getAdminLink({ deviceId: id }))?.url).toBe('http://192.0.2.44:8080/')
  })

  it('answers null when no web_server port was ever seen', async () => {
    const { provider, id } = adminLink([], { lastAddress: '192.0.2.44' })
    expect(await provider.getAdminLink({ deviceId: id })).toBeNull()
  })

  it('the live session wins over what was stored', async () => {
    attach({ host: '192.0.2.99', webserverPort: 8081 })
    const { provider, id } = adminLink([], { lastAddress: '192.0.2.44', webServerPort: 8080 })
    expect((await provider.getAdminLink({ deviceId: id }))?.url).toBe('http://192.0.2.99:8081/')
  })

  it('a connect stores the address, the ports and the mDNS name for the offline link', async () => {
    attach({ host: '192.0.2.44', webserverPort: 8080, name: 'presa-mikrowelle' })
    const { device } = adminLink()
    device.onBoardConnected()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(device.config.get('lastAddress')).toBe('192.0.2.44')
    expect(device.config.get('webServerPort')).toBe(8080)
    expect(device.config.get('mdnsName')).toBe('presa-mikrowelle.local')
  })
})
