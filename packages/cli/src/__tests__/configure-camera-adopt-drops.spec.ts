/**
 * planning#1206 phase 3: a camera password reaches `adoptDevice` / `createDevice` through the local drop
 * file. The value exists only as a local inside the tool; it appears nowhere but in the body of that one
 * write, however the hub answers.
 */
import { MutationGate, type AuditRecord } from '@dominevo/develop'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { adoptCameraSpec, adoptCameras, type DropDoor } from '../mcp/configure-camera-adopt.js'
import { requestSecret } from '../mcp/configure-secret-drop.js'
import type { McpContext } from '../mcp/context.js'
import { ADDRESSES, dryRunOf } from './configure-fixtures.js'
import { fakeHub, type FakeHub } from './ops-fake-hub.js'

const SECRET = 'Pw/with+odd&chars=1'
const OTHER_SECRET = 'Second&pw/9'

const FORM = {
  sections: [
    {
      id: 's',
      fields: [
        { type: 'text', key: 'host', label: 'Host' },
        { type: 'password', key: 'password', label: 'Password' },
        { type: 'text', key: 'channel', label: 'Channel' },
        { type: 'number', key: 'port', label: 'Port' },
        { type: 'text', key: 'uid', label: 'UID' },
        { type: 'text', key: 'udpDiscoveryMethod', label: 'Discovery' },
        { type: 'text', key: 'region', label: 'Region' },
        { type: 'text', key: 'callbackHost', label: 'Callback host' },
        { type: 'number', key: 'influxPort', label: 'Influx port' },
        { type: 'boolean', key: 'https', label: 'HTTPS' },
        { type: 'boolean', key: 'allowSelfSigned', label: 'Self-signed' },
        { type: 'text', key: 'username', label: 'User' },
      ],
    },
  ],
}

const cand = (stableId: string, host: string) => ({
  stableId,
  type: 'camera',
  suggestedName: `Cam ${stableId}`,
  prefilledConfig: { host },
  needsParams: ['password'],
})
const A = 'provider-reolink::a'
const B = 'provider-reolink::b'
const C = 'provider-reolink::c'

interface Rig {
  readonly ctx: McpContext
  readonly hub: FakeHub
  readonly audit: AuditRecord[]
  readonly opened: string[]
  readonly devices: { id: number; name: string }[]
}

interface RigOptions {
  /** What a hub write does: by default it creates one device and echoes the password in its answer. */
  readonly adopt?: (input: unknown, devices: { id: number; name: string }[]) => unknown
}

async function rig(options: RigOptions = {}): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'adopt-drop-'))
  const devices: { id: number; name: string }[] = []
  const adopt =
    options.adopt ??
    ((_input, list) => {
      const made = {
        id: 100 + list.length,
        name: `Device ${100 + list.length}`,
      }
      list.push(made)
      return { ...made, config: { host: 'h', password: SECRET } }
    })
  const hub = fakeHub({
    'deviceManager.discoverAllProviders': {
      groups: [
        {
          addonId: 'provider-reolink',
          label: 'Reolink',
          candidates: [cand('a', '192.0.2.10'), cand('b', '192.0.2.11'), cand('c', '192.0.2.12')],
          error: null,
        },
      ],
    },
    'deviceManager.previewDeviceOwner': {
      kind: 'integration',
      integrationId: 'int-reolink',
      name: 'Reolink - Home',
    },
    'integrationInstances.describe': {
      kinds: [{ id: 'reolink', functionCap: 'device-provider' }],
    },
    'deviceManager.getCreationSchema': FORM,
    'deviceManager.listAll': () => devices.map((d) => ({ ...d })),
    'deviceManager.adoptDevice': (input: unknown) => adopt(input, devices),
    'deviceManager.createDevice': (input: unknown) => adopt(input, devices),
    'localNetwork.getAddresses': ADDRESSES,
    'addons.list': [
      {
        manifest: {
          id: 'provider-reolink',
          name: 'Reolink',
          packageName: '@dominevo/addon-provider-reolink',
          packageVersion: '1.0.0',
          capabilities: ['device-provider'],
        },
      },
    ],
    'deviceManager.discoveryProviders': { providers: [] },
  })
  const audit: AuditRecord[] = []
  const opened: string[] = []
  const ctx: McpContext = {
    ...hub.ctx,
    gate: new MutationGate({
      allowMutations: true,
      audit: (r) => audit.push(r),
    }),
    secretDrop: {
      dir,
      open: async (path) => {
        opened.push(path)
        return true
      },
    },
  }
  return { ctx, hub, audit, opened, devices }
}

/** A drop for the password field, pasted with `value` (or left empty). */
async function drop(r: Rig, value: string | null): Promise<string> {
  const out = z.object({ status: z.literal('ok'), dropId: z.string() }).parse(
    await requestSecret(r.ctx, {
      kind: 'device-creation',
      addonId: 'provider-reolink',
      field: 'password',
    }),
  )
  const path = r.opened.at(-1) ?? ''
  if (value !== null) await writeFile(path, `${await readFile(path, 'utf8')}${value}\n`)
  return out.dropId
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const WRITE_PATHS: ReadonlySet<string> = new Set([
  'deviceManager.adoptDevice',
  'deviceManager.createDevice',
])

async function confirmed(ctx: McpContext, args: Parameters<typeof adoptCameras>[1]) {
  const dry = await adoptCameras(ctx, args, undefined)
  const { token } = dryRunOf(dry)
  const done = await adoptCameras(ctx, args, token)
  return { dry, done }
}

describe('configure_camera_adopt with a secret drop', () => {
  it('NO LEAK: the value is only in the body of the write, even when the hub echoes it', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const { dry, done } = await confirmed(r.ctx, {
      candidateIds: [A, B],
      secretDrops: [{ dropId: id }],
    })
    expect(done).toMatchObject({
      status: 'executed',
      result: { adopted: 2, created: 2 },
    })
    const writes = r.hub.calls.filter((c) => WRITE_PATHS.has(c.path))
    expect(writes).toHaveLength(2)
    for (const w of writes) expect(JSON.stringify(w.input)).toContain(SECRET)
    const elsewhere = JSON.stringify([
      dry,
      done,
      r.audit,
      r.hub.calls.filter((c) => !WRITE_PATHS.has(c.path)),
    ])
    for (const form of [SECRET, encodeURIComponent(SECRET), Buffer.from(SECRET).toString('base64')])
      expect(elsewhere).not.toContain(form)
  })

  it('NO LEAK: a hub error that repeats the value is answered with code and status only', async () => {
    const r = await rig({
      adopt: () => {
        throw new Error(`login failed for password ${SECRET}`)
      },
    })
    const id = await drop(r, SECRET)
    const { dry, done } = await confirmed(r.ctx, {
      candidateIds: [A],
      secretDrops: [{ dropId: id }],
    })
    expect(JSON.stringify(done)).toContain('failed')
    expect(JSON.stringify([dry, done, r.audit])).not.toContain(SECRET)
    expect(JSON.stringify([dry, done, r.audit])).not.toContain('login failed')
  })

  it('ONE TOKEN: three candidates and one drop make one preview; another candidate set invalidates it', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const args = { candidateIds: [A, B, C], secretDrops: [{ dropId: id }] }
    const dry = await adoptCameras(r.ctx, args, undefined)
    const view = dryRunOf(dry)
    expect(view.token).toBeDefined()
    expect(JSON.stringify(view.describe)).toContain('"expectedDevices":3')
    for (const cid of [A, B, C]) expect(JSON.stringify(view.describe)).toContain(cid)
    expect(JSON.stringify(view.describe)).toContain('"password":"filled"')
    const swapped = await adoptCameras(
      r.ctx,
      { candidateIds: [A, B], secretDrops: [{ dropId: id }] },
      view.token,
    )
    expect(swapped).toMatchObject({ status: 'refused' })
    expect(r.hub.calls.filter((c) => WRITE_PATHS.has(c.path))).toEqual([])
  })

  it('DROP STATE: an empty drop makes the preview non-confirmable; the drop file is destroyed after execute', async () => {
    const r = await rig()
    const empty = await drop(r, null)
    const dry = await adoptCameras(
      r.ctx,
      { candidateIds: [A], secretDrops: [{ dropId: empty }] },
      undefined,
    )
    expect(dryRunOf(dry).token).toBeUndefined()
    expect(JSON.stringify(dryRunOf(dry).describe)).toContain('"password":"empty"')
    const filled = await drop(r, SECRET)
    const path = r.opened.at(-1) ?? ''
    expect(await exists(path)).toBe(true)
    await confirmed(r.ctx, {
      candidateIds: [A],
      secretDrops: [{ dropId: filled }],
    })
    expect(await exists(path)).toBe(false)
  })

  it('SCOPES: each drop fills the candidates it names, one confirmation for the batch', async () => {
    const r = await rig()
    const one = await drop(r, SECRET)
    const two = await drop(r, OTHER_SECRET)
    const { done } = await confirmed(r.ctx, {
      candidateIds: [A, B],
      secretDrops: [
        { dropId: one, candidateIds: [A] },
        { dropId: two, candidateIds: [B] },
      ],
    })
    expect(done).toMatchObject({ status: 'executed', result: { adopted: 2 } })
    const bodies = r.hub.calls
      .filter((c) => c.path === 'deviceManager.adoptDevice')
      .map((c) => JSON.stringify(c.input))
    expect(bodies[0]).toContain(SECRET)
    expect(bodies[0]).not.toContain(OTHER_SECRET)
    expect(bodies[1]).toContain(OTHER_SECRET)
    expect(bodies[1]).not.toContain(SECRET)
  })

  it('COUNT: three acknowledged adopts with two devices listed is a mismatch; a container plus lenses is not', async () => {
    const lost = await rig({
      adopt: (_i, list) => {
        const made = { id: 200 + list.length, name: `D${list.length}` }
        // the third acknowledgement names a device the hub never lists
        if (list.length < 2) list.push(made)
        return { ...made }
      },
    })
    const id = await drop(lost, SECRET)
    const { done } = await confirmed(lost.ctx, {
      candidateIds: [A, B, C],
      secretDrops: [{ dropId: id }],
    })
    expect(done).toMatchObject({ result: { created: 2, countMismatch: true } })

    const lenses = await rig({
      adopt: (_i, list) => {
        for (const n of ['container', 'lens 1', 'lens 2'])
          list.push({ id: 300 + list.length, name: n })
        return { id: 300, name: 'container' }
      },
    })
    const id2 = await drop(lenses, SECRET)
    const multi = await confirmed(lenses.ctx, {
      candidateIds: [A],
      secretDrops: [{ dropId: id2 }],
    })
    expect(multi.done).toMatchObject({ result: { adopted: 1, created: 3 } })
    expect(JSON.stringify(multi.done)).not.toContain('countMismatch')
  }, 20_000)

  it('PARAMS: a secret key as a plain parameter is refused, a non-secret one is merged', async () => {
    const r = await rig()
    const refused = await adoptCameras(
      r.ctx,
      { candidateIds: [A], params: { password: SECRET } },
      undefined,
    )
    expect(dryRunOf(refused).token).toBeUndefined()
    expect(JSON.stringify(refused)).not.toContain(SECRET)
    expect(JSON.stringify(refused)).toContain('passed as params and were NOT used')
    const id = await drop(r, SECRET)
    await confirmed(r.ctx, {
      candidateIds: [A],
      params: { channel: '5' },
      secretDrops: [{ dropId: id }],
    })
    const body = r.hub.calls.find((c) => c.path === 'deviceManager.adoptDevice')?.input
    expect(JSON.stringify(body)).toContain('"channel":"5"')
  })

  it('BINDING: params cannot replace a scanned candidate address; the preview names the key and shows the other values', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const dry = await adoptCameras(
      r.ctx,
      {
        candidateIds: [A],
        params: { host: '198.51.100.5' },
        secretDrops: [{ dropId: id }],
      },
      undefined,
    )
    expect(dryRunOf(dry).token).toBeUndefined()
    expect(JSON.stringify(dry)).toContain('host')
    expect(r.hub.calls.filter((c) => WRITE_PATHS.has(c.path))).toEqual([])
    const shown = await adoptCameras(
      r.ctx,
      {
        candidateIds: [A],
        params: { channel: '5' },
        secretDrops: [{ dropId: id }],
      },
      undefined,
    )
    expect(JSON.stringify(dryRunOf(shown).describe)).toContain('"channel":"5"')
  })

  it('BINDING: a candidate params cannot set ANY routing key, prefilled or not (port, uid, discovery), and the preview names it', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    for (const key of [
      'port',
      'uid',
      'udpDiscoveryMethod',
      'region',
      'callbackHost',
      'influxPort',
      'https',
      'allowSelfSigned',
    ]) {
      const dry = await adoptCameras(
        r.ctx,
        {
          candidateIds: [A],
          params: {
            [key]: key === 'https' || key === 'allowSelfSigned' ? key === 'allowSelfSigned' : '9',
          },
          secretDrops: [{ dropId: id }],
        },
        undefined,
      )
      expect(dryRunOf(dry).token, key).toBeUndefined()
      expect(JSON.stringify(dry), key).toContain(key)
      expect(JSON.stringify(dry), key).toContain('manual')
    }
    expect(r.hub.calls.filter((c) => WRITE_PATHS.has(c.path))).toEqual([])
  })

  it('a candidate params may set the allow-listed keys (channel, username)', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const dry = await adoptCameras(
      r.ctx,
      {
        candidateIds: [A],
        params: { channel: '3', username: 'viewer' },
        secretDrops: [{ dropId: id }],
      },
      undefined,
    )
    expect(dryRunOf(dry).token).toBeDefined()
  })

  it('the adopt preview shows where each camera is sent (sendsTo), never the password', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const dry = await adoptCameras(
      r.ctx,
      {
        candidateIds: [A],
        params: { channel: '5' },
        secretDrops: [{ dropId: id }],
      },
      undefined,
    )
    const text = JSON.stringify(dryRunOf(dry).describe)
    expect(text).toContain('sendsTo')
    expect(text).toContain('192.0.2.10')
    expect(text).not.toContain(SECRET)
  })

  it('a batch that stops midway names the cameras already adopted, without the value', async () => {
    let writes = 0
    const r = await rig({
      adopt: (_input, list) => {
        writes += 1
        if (writes === 2) {
          // An answer the tool cannot even read: reading its fields throws, outside any per-camera catch.
          return {
            get id(): number {
              throw new Error(`broken answer for ${SECRET}`)
            },
            name: 'x',
          }
        }
        const made = {
          id: 100 + list.length,
          name: `Device ${100 + list.length}`,
        }
        list.push(made)
        return made
      },
    })
    const id = await drop(r, SECRET)
    const failure = await confirmed(r.ctx, {
      candidateIds: [A, B],
      secretDrops: [{ dropId: id }],
    }).then(
      () => 'no failure',
      (err: unknown) => (err instanceof Error ? err.message : 'not an error'),
    )
    expect(failure).toContain('Already adopted before the failure: 100 (Device 100)')
    expect(JSON.stringify([failure, r.audit])).not.toContain(SECRET)
    expect(failure).not.toContain('broken answer')
  })

  it('a drop that cannot be loaded does not keep the others: every referenced drop is consumed', async () => {
    const r = await rig()
    const hub = await r.ctx.hub()
    if (!hub.ok) throw new Error('no hub')
    const consumed: string[] = []
    const door: DropDoor = {
      resolve: async () => ({ ok: false, reason: 'drop two vanished' }),
      read: async () => ({ state: 'empty' }),
      consume: async (ids) => {
        consumed.push(...ids)
      },
    }
    const spec = adoptCameraSpec(hub.connection.client, door)
    await expect(
      spec.execute({
        candidateIds: [A],
        secretDrops: [{ dropId: 'one' }, { dropId: 'two' }],
      }),
    ).rejects.toThrow('vanished')
    expect(consumed).toEqual(['one', 'two'])
  })

  it('without a drop a candidate that needs the password still points to the creation drop', async () => {
    const r = await rig()
    const dry = await adoptCameras(r.ctx, { candidateIds: [A] }, undefined)
    expect(JSON.stringify(dry)).toContain('device-creation')
    expect(dryRunOf(dry).token).toBeUndefined()
  })

  it('a manual add takes the drop into createDevice, and a failed create never echoes the value', async () => {
    const r = await rig()
    const id = await drop(r, SECRET)
    const args = {
      manual: { addonId: 'provider-reolink', config: { host: '192.0.2.50' } },
      secretDrops: [{ dropId: id }],
    }
    const { done } = await confirmed(r.ctx, args)
    expect(done).toMatchObject({ status: 'executed', result: { adopted: 1 } })
    const write = r.hub.calls.find((c) => c.path === 'deviceManager.createDevice')
    expect(JSON.stringify(write?.input)).toContain(SECRET)
    expect(JSON.stringify([done, r.audit])).not.toContain(SECRET)
  })
})
