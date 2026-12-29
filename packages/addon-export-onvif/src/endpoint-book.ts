/**
 * The identity book: every (instance, device) pair that was ever exposed keeps ONE endpoint — its
 * port, MAC, uuid and serial — so an NVR that adopted the camera keeps recognising it across
 * restarts, an unexpose and a later re-expose. The book is the only place a port is chosen.
 *
 * The port space is global to the addon: two instances never answer on the same port, and a
 * camera's RTSP front sits `RTSP_PORT_OFFSET` above its ONVIF port, so both must be free.
 */
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import type { RecordKindHandle } from '@dominevo/types'
import {
  DEFAULT_BASE_PORT,
  endpointKey,
  type OnvifEndpointBody,
  RTSP_PORT_OFFSET,
} from './settings-schema.js'

/** True when the host lets this process bind the port right now. */
export function portIsBindable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.listen(port, () => probe.close(() => resolve(true)))
  })
}

export interface AllocateInput {
  readonly instanceId: string
  readonly deviceId: number
  readonly name: string
  readonly basePort?: number
  readonly ip?: string
}

const PAGE = 500

function digest(seed: string): Buffer {
  return createHash('sha1').update(seed).digest()
}

/** A stable, locally administered unicast MAC for one endpoint. */
export function macOf(instanceId: string, deviceId: number): string {
  const bytes = digest(`mac:${instanceId}:${deviceId}`).subarray(0, 6)
  const first = ((bytes[0] ?? 0) & 0xfc) | 0x02
  return [first, ...bytes.subarray(1)].map((b) => b.toString(16).padStart(2, '0')).join(':')
}

/** A stable RFC 4122 style uuid for one endpoint. */
export function uuidOf(instanceId: string, deviceId: number): string {
  const hex = digest(`uuid:${instanceId}:${deviceId}`).toString('hex').slice(0, 32)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}

export function serialOf(instanceId: string, deviceId: number): string {
  return digest(`serial:${instanceId}:${deviceId}`).toString('hex').slice(0, 12).toUpperCase()
}

export class EndpointBook {
  private readonly rows = new Map<string, OnvifEndpointBody>()
  private writes: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly store: RecordKindHandle<OnvifEndpointBody>,
    private readonly bindable: (port: number) => Promise<boolean> = portIsBindable,
  ) {}

  async load(): Promise<void> {
    this.rows.clear()
    let cursor: string | undefined
    for (;;) {
      const page = await this.store.query({ limit: PAGE, ...(cursor ? { cursor } : {}) })
      for (const row of page.records) {
        this.rows.set(endpointKey(row.data.instanceId, row.data.deviceId), row.data)
      }
      if (page.nextCursor === null) return
      cursor = page.nextCursor
    }
  }

  get(instanceId: string, deviceId: number): OnvifEndpointBody | undefined {
    return this.rows.get(endpointKey(instanceId, deviceId))
  }

  list(instanceId: string): readonly OnvifEndpointBody[] {
    return [...this.rows.values()]
      .filter((row) => row.instanceId === instanceId)
      .sort((a, b) => a.deviceId - b.deviceId)
  }

  listAll(): readonly OnvifEndpointBody[] {
    return [...this.rows.values()]
  }

  /** The endpoint of the pair: the kept one, or a fresh one on the lowest free port. */
  allocate(input: AllocateInput): Promise<OnvifEndpointBody> {
    return this.serialized(async () => {
      const existing = this.get(input.instanceId, input.deviceId)
      if (existing !== undefined) {
        if (existing.exposed && existing.name === input.name) return existing
        return this.write({ ...existing, name: input.name, exposed: true })
      }
      const port = await this.freePort(input.basePort ?? DEFAULT_BASE_PORT)
      return this.write({
        name: input.name,
        instanceId: input.instanceId,
        deviceId: input.deviceId,
        port,
        ...(input.ip !== undefined ? { ip: input.ip } : {}),
        mac: macOf(input.instanceId, input.deviceId),
        uuid: uuidOf(input.instanceId, input.deviceId),
        serial: serialOf(input.instanceId, input.deviceId),
        exposed: true,
      })
    })
  }

  /** Mark the pair unexposed; the port stays reserved. */
  setExposed(instanceId: string, deviceId: number, exposed: boolean): Promise<void> {
    return this.serialized(async () => {
      const existing = this.get(instanceId, deviceId)
      if (existing === undefined || existing.exposed === exposed) return
      await this.write({ ...existing, exposed })
    })
  }

  /**
   * The operator changed the first port of an instance: its cameras move to ports from the new
   * base, in device order. Identity (uuid, MAC, serial) stays, so an NVR finds them again by
   * discovery. Other instances' ports are untouched.
   */
  reassignPorts(instanceId: string, basePort: number): Promise<void> {
    return this.serialized(async () => {
      const mine = this.list(instanceId)
      for (const row of mine) this.rows.delete(endpointKey(row.instanceId, row.deviceId))
      try {
        for (const row of mine) {
          await this.write({ ...row, port: await this.freePort(basePort) })
        }
      } finally {
        for (const row of mine) {
          const key = endpointKey(row.instanceId, row.deviceId)
          if (!this.rows.has(key)) this.rows.set(key, row)
        }
      }
    })
  }

  /** Forget the macvlan addresses of an instance (its range or network changed). */
  clearIps(instanceId: string): Promise<void> {
    return this.serialized(async () => {
      for (const row of this.list(instanceId)) {
        if (row.ip === undefined) continue
        const { ip: _dropped, ...rest } = row
        await this.write(rest)
      }
    })
  }

  /** Keep the macvlan address chosen for the pair. */
  setIp(instanceId: string, deviceId: number, ip: string): Promise<OnvifEndpointBody | undefined> {
    return this.serialized(async () => {
      const existing = this.get(instanceId, deviceId)
      if (existing === undefined) return undefined
      if (existing.ip === ip) return existing
      return this.write({ ...existing, ip })
    })
  }

  /** Give the pair up entirely: its port is free again. */
  release(instanceId: string, deviceId: number): Promise<boolean> {
    return this.serialized(async () => {
      const key = endpointKey(instanceId, deviceId)
      if (!this.rows.has(key)) return false
      await this.store.delete(key)
      this.rows.delete(key)
      return true
    })
  }

  /** Every endpoint of one device, across instances (the device was removed). */
  forgetDevice(deviceId: number): Promise<number> {
    return this.serialized(async () => {
      const keys = [...this.rows.values()]
        .filter((row) => row.deviceId === deviceId)
        .map((row) => endpointKey(row.instanceId, row.deviceId))
      for (const key of keys) {
        await this.store.delete(key)
        this.rows.delete(key)
      }
      return keys.length
    })
  }

  /**
   * Re-key every endpoint of `from` onto `to` (planning#1204), keeping the port, MAC, uuid and
   * serial, so an NVR that knows the endpoint finds it again. An instance that already holds an
   * endpoint for `to` keeps THAT one, and `from`'s is released (`merged`). `instances`
   * limits the move to those instances; the endpoints of the others stay with `from`.
   */
  moveDevice(
    from: number,
    to: number,
    instances: readonly string[],
  ): Promise<readonly { readonly instanceId: string; readonly merged: boolean }[]> {
    return this.serialized(async () => {
      const moved: { instanceId: string; merged: boolean }[] = []
      for (const row of [...this.rows.values()].filter(
        (r) => r.deviceId === from && instances.includes(r.instanceId),
      )) {
        const merged = this.rows.has(endpointKey(row.instanceId, to))
        if (!merged) await this.write({ ...row, deviceId: to })
        const oldKey = endpointKey(row.instanceId, from)
        await this.store.delete(oldKey)
        this.rows.delete(oldKey)
        moved.push({ instanceId: row.instanceId, merged })
      }
      return moved
    })
  }

  /** Every endpoint of one instance (the instance was deleted). */
  dropInstance(instanceId: string): Promise<number> {
    return this.serialized(async () => {
      const keys = this.list(instanceId).map((row) => endpointKey(row.instanceId, row.deviceId))
      for (const key of keys) {
        await this.store.delete(key)
        this.rows.delete(key)
      }
      return keys.length
    })
  }

  /** The lowest port at or above `from` that neither the book nor the host holds, with its RTSP twin. */
  private async freePort(from: number): Promise<number> {
    const taken = new Set<number>()
    for (const row of this.rows.values()) {
      taken.add(row.port)
      taken.add(row.port + RTSP_PORT_OFFSET)
    }
    for (let port = from; port < 65535 - RTSP_PORT_OFFSET; port += 1) {
      if (taken.has(port) || taken.has(port + RTSP_PORT_OFFSET)) continue
      if ((await this.bindable(port)) && (await this.bindable(port + RTSP_PORT_OFFSET))) return port
    }
    throw new Error(`export-onvif: no free port at or above ${from}`)
  }

  private async write(body: OnvifEndpointBody): Promise<OnvifEndpointBody> {
    const key = endpointKey(body.instanceId, body.deviceId)
    await this.store.put({ id: key, data: body })
    this.rows.set(key, body)
    return body
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writes.then(task, task)
    this.writes = run.catch(() => undefined)
    return run
  }
}
