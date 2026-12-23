/**
 * R5 — non-camera devices exported like HomeKit does, where Alexa has an
 * interface (D775).
 */
import type { AddonContext } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildGenericDeviceEndpoint } from '../endpoints/generic-device.js'
import { buildEndpointsForExposedDevice, readIsNotACamera } from '../handlers/discovery.js'
import { genericPropertyFor } from '../handlers/generic-state.js'
import { alexaLockStateFor, handleLock } from '../handlers/lock-controller.js'
import { stateReportsFor } from '../state-reports/state-change-map.js'
import { fakeBuildContext, quietLogger } from './helpers/fake-device-api.js'

describe('lock state mapping (D984)', () => {
  it('reports a lock with an open door as UNLOCKED, a jam as JAMMED', () => {
    expect(alexaLockStateFor('door-open')).toBe('UNLOCKED')
    expect(alexaLockStateFor('jammed')).toBe('JAMMED')
    expect(alexaLockStateFor('locked')).toBe('LOCKED')
  })
})

describe('generic endpoint shape', () => {
  it('a lock is a SMARTLOCK with LockController and EndpointHealth', () => {
    const e = buildGenericDeviceEndpoint({
      deviceId: 5,
      stableId: 's',
      name: 'Front lock',
      type: 'lock',
      capNames: ['lock-control'],
    })
    expect(e?.endpointId).toBe('5__dev')
    expect(e?.displayCategories).toEqual(['SMARTLOCK'])
    expect(e?.capabilities.map((c) => c.interface)).toEqual([
      'Alexa',
      'Alexa.LockController',
      'Alexa.EndpointHealth',
    ])
  })

  it('a switch with brightness is a LIGHT; motion + presence declare MotionSensor once', () => {
    expect(
      buildGenericDeviceEndpoint({
        deviceId: 1,
        stableId: 's',
        name: 'x',
        type: 'switch',
        capNames: ['switch', 'brightness'],
      })?.displayCategories,
    ).toEqual(['LIGHT'])
    const both = buildGenericDeviceEndpoint({
      deviceId: 1,
      stableId: 's',
      name: 'x',
      type: 'sensor',
      capNames: ['motion', 'presence'],
    })
    expect(both?.capabilities.filter((c) => c.interface === 'Alexa.MotionSensor')).toHaveLength(1)
  })

  it('smoke, CO and leak sensors have no Alexa interface — no endpoint, not a fake one', async () => {
    const eps = await buildEndpointsForExposedDevice(
      1,
      fakeBuildContext([
        { id: 1, name: 'Smoke', type: 'sensor', capNames: ['smoke', 'carbon-monoxide', 'flood'] },
      ]),
    )
    expect(eps).toEqual([])
  })

  // Only a camera becomes a camera endpoint. A type this export has no mapping
  // for used to fall through to the camera builder and was published as a
  // CAMERA with a stream and a snapshot interface it could never serve.
  it('a device type with no mapping is not published as a camera', async () => {
    const eps = await buildEndpointsForExposedDevice(
      1,
      fakeBuildContext([{ id: 1, name: 'Valve', type: 'valve', capNames: ['device-status'] }], {
        snapshots: true,
      }),
    )
    expect(eps).toEqual([])
  })

  // Such a device was built through the camera path before, and the switches
  // under it worked: they are still built, under the same ids, without the
  // camera endpoint.
  it('a device that is not a camera still publishes its child switches, privacy and autotrack', async () => {
    const eps = await buildEndpointsForExposedDevice(
      1,
      fakeBuildContext(
        [
          { id: 1, name: 'Box', type: 'container', capNames: ['privacy-mask', 'ptz-autotrack'] },
          { id: 2, name: 'Relay', type: 'switch', capNames: ['switch'], parentDeviceId: 1 },
        ],
        { snapshots: true },
      ),
    )
    expect(eps.map((e) => e.endpointId).sort()).toEqual(['1__2', '1__autotrack', '1__privacy'])
  })

  it('says once per device that a non-camera was not published, without claiming its type has no mapping', async () => {
    const lines: string[] = []
    const logger = {
      ...quietLogger,
      info: (message: string, extra?: { meta?: Record<string, unknown> }) => {
        lines.push(`${message} ${String(extra?.meta?.['reason'] ?? '')}`)
      },
      warn: (message: string) => {
        lines.push(message)
      },
    }
    const context = {
      ...fakeBuildContext([{ id: 91, name: 'Valve', type: 'valve', capNames: ['device-status'] }]),
      logger,
    }
    await buildEndpointsForExposedDevice(91, context)
    await buildEndpointsForExposedDevice(91, context)
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('no Alexa mapping')
    expect(lines[0]).toContain('valve')
  })
})

describe('is this device, by a successful read, not a camera', () => {
  const api = (device: unknown, fail = false) =>
    fakeBuildContext([], {
      api: {
        deviceManager: {
          getDevice: {
            query: async () => {
              if (fail) throw new Error('registry unreachable')
              return device
            },
          },
        },
      },
    }).ctx.api

  it('yes only for a known type other than camera', async () => {
    expect(await readIsNotACamera(api({ id: 1, type: 'switch' }), 1, quietLogger)).toBe(true)
    expect(await readIsNotACamera(api({ id: 1, type: 'valve' }), 1, quietLogger)).toBe(true)
  })

  it('no for a camera, a missing device, a type nobody declares, and a failed read', async () => {
    expect(await readIsNotACamera(api({ id: 1, type: 'camera' }), 1, quietLogger)).toBe(false)
    expect(await readIsNotACamera(api(null), 1, quietLogger)).toBe(false)
    expect(await readIsNotACamera(api({ id: 1, type: 'no-such-type' }), 1, quietLogger)).toBe(false)
    // The registry's placeholder for a device whose real type has not arrived.
    expect(await readIsNotACamera(api({ id: 1, type: 'generic' }), 1, quietLogger)).toBe(false)
    expect(await readIsNotACamera(api({ id: 1 }), 1, quietLogger)).toBe(false)
    expect(await readIsNotACamera(api(null, true), 1, quietLogger)).toBe(false)
  })
})

describe('generic state', () => {
  it('maps every slice the way Amazon names it', () => {
    expect(genericPropertyFor('contact', { entryOpen: true })).toMatchObject({
      namespace: 'Alexa.ContactSensor',
      value: 'DETECTED',
    })
    expect(genericPropertyFor('lock-control', { state: 'unlocking' })?.value).toBe('UNLOCKED')
    expect(genericPropertyFor('lock-control', { state: 'jammed' })?.value).toBe('JAMMED')
    expect(genericPropertyFor('temperature-sensor', { temperature: 21.34 })?.value).toEqual({
      value: 21.3,
      scale: 'CELSIUS',
    })
    expect(genericPropertyFor('humidity-sensor', { humidity: 48 })?.value).toEqual({ value: 48 })
    expect(genericPropertyFor('presence', { state: 'not_home' })?.value).toBe('NOT_DETECTED')
  })

  it('a null reading publishes nothing — never 0 (D393)', () => {
    expect(genericPropertyFor('temperature-sensor', { temperature: null })).toBeNull()
    expect(genericPropertyFor('humidity-sensor', { humidity: null })).toBeNull()
  })

  it('a lock change on an exported lock becomes a LockController report', () => {
    const out = stateReportsFor(
      { deviceId: 5, capName: 'lock-control', slice: { state: 'locked' } },
      { 5: ['5__dev'] },
    )
    expect(out).toEqual({
      kind: 'reports',
      reports: [
        {
          exposedDeviceId: 5,
          endpointId: '5__dev',
          interfaceName: 'Alexa.LockController',
          properties: [{ namespace: 'Alexa.LockController', name: 'lockState', value: 'LOCKED' }],
        },
      ],
    })
  })
})

describe('LockController directive', () => {
  it('locks through lock-control and answers lockState in the context', async () => {
    const lock = vi.fn(async () => undefined)
    const ctx = {
      api: {
        lockControl: {
          lock: { mutate: lock },
          unlock: { mutate: vi.fn() },
          getStatus: { query: async () => ({ state: 'locked', lastChangedAt: 1 }) },
        },
      },
    } as unknown as AddonContext
    const res = (await handleLock(
      {
        namespace: 'Alexa.LockController',
        name: 'Lock',
        payloadVersion: '3',
        messageId: 'm',
        correlationToken: 'c',
      },
      { endpointId: '5__dev' },
      { ctx, logger: quietLogger },
      { userId: 'amzn1.account.X', username: 'Ada', scopes: [] },
    )) as {
      event: { header: { name: string } }
      context: { properties: Array<{ value: unknown }> }
    }
    expect(lock).toHaveBeenCalledWith({ deviceId: 5 }, expect.anything())
    // The linked Alexa account rides on the command as an on-behalf claim.
    const options = Reflect.get(lock.mock.calls[0] ?? [], 1)
    expect(Object.values(Reflect.get(options, 'context'))).toEqual([
      { kind: 'on-behalf', source: 'alexa', principalId: 'amzn1.account.X', principalName: 'Ada' },
    ])
    expect(res.event.header.name).toBe('Response')
    expect(res.context.properties[0]?.value).toBe('LOCKED')
  })
})
