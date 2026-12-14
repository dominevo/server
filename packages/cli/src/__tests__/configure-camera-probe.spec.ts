/** planning#1206 phase 3: `configure_camera_probe` tests a credential before a device exists. */
import { MutationGate } from '@dominevo/develop'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { dryRunOf } from './configure-fixtures.js'
import { configureCameraProbe, scrubDropValues } from '../mcp/configure-camera-probe.js'
import { requestSecret } from '../mcp/configure-secret-drop.js'
import type { McpContext } from '../mcp/context.js'
import { asProtectedTier } from './configure-fixtures.js'
import { fakeHub, type FakeHub } from './ops-fake-hub.js'

const SECRET = 'Pw/with+odd&chars=1'

const form = (withProbe: boolean) => ({
  sections: [
    {
      id: 's',
      fields: [
        { type: 'text', key: 'host', label: 'Host' },
        { type: 'password', key: 'password', label: 'Password' },
        { type: 'number', key: 'port', label: 'Port' },
        { type: 'text', key: 'udpDiscoveryMethod', label: 'Discovery' },
        { type: 'text', key: 'channel', label: 'Channel' },
        { type: 'text', key: 'region', label: 'Region' },
        { type: 'text', key: 'callbackHost', label: 'Callback host' },
        { type: 'number', key: 'influxPort', label: 'Influx port' },
        { type: 'boolean', key: 'https', label: 'HTTPS' },
        { type: 'boolean', key: 'allowSelfSigned', label: 'Self-signed' },
        { type: 'text', key: 'username', label: 'User' },
        ...(withProbe ? [{ type: 'probe', key: 'uid', label: 'Detect' }] : []),
      ],
    },
  ],
})

interface Rig {
  readonly ctx: McpContext
  readonly hub: FakeHub
  readonly opened: string[]
}

async function rig(probe: unknown, withProbe = true): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'probe-drop-'))
  const hub = fakeHub({
    'deviceManager.discoverAllProviders': {
      groups: [
        {
          addonId: 'provider-reolink',
          label: 'Reolink',
          candidates: [
            {
              stableId: 'a',
              type: 'camera',
              suggestedName: 'A',
              prefilledConfig: { host: '192.0.2.10' },
              needsParams: ['password'],
            },
          ],
          error: null,
        },
      ],
    },
    'deviceManager.getCreationSchema': form(withProbe),
    'deviceManager.testCreationField': probe,
    'deviceManager.probeStreams': [
      { streamId: 'main', width: 3840, height: 2160, codec: 'h265', fps: 25 },
      { streamId: 'sub' },
    ],
  })
  const opened: string[] = []
  const ctx: McpContext = {
    ...hub.ctx,
    gate: new MutationGate({ allowMutations: true, audit: () => {} }),
    secretDrop: {
      dir,
      open: async (p) => {
        opened.push(p)
        return true
      },
    },
  }
  return { ctx, hub, opened }
}

async function drop(r: Rig, value: string): Promise<string> {
  const out = z.object({ dropId: z.string() }).parse(
    await requestSecret(r.ctx, {
      kind: 'device-creation',
      addonId: 'provider-reolink',
      field: 'password',
    }),
  )
  const path = r.opened.at(-1) ?? ''
  await writeFile(path, `${await readFile(path, 'utf8')}${value}\n`)
  return out.dropId
}

describe('configure_camera_probe', () => {
  it('sends the drop value in formValues and never returns it, even when the hub error repeats it', async () => {
    const r = await rig({
      status: 'error',
      error: `login failed for ${SECRET} / ${encodeURIComponent(SECRET)} / ${Buffer.from(SECRET).toString('base64')}`,
    })
    const id = await drop(r, SECRET)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
      secretDrops: [{ dropId: id }],
    })
    const call = r.hub.calls.find((c) => c.path === 'deviceManager.testCreationField')
    expect(JSON.stringify(call?.input)).toContain(SECRET)
    expect(call?.input).toMatchObject({
      addonId: 'provider-reolink',
      type: 'camera',
      key: 'uid',
    })
    const text = JSON.stringify(out)
    expect(text).toContain('login failed')
    for (const variant of [
      SECRET,
      encodeURIComponent(SECRET),
      Buffer.from(SECRET).toString('base64'),
    ])
      expect(text).not.toContain(variant)
  })

  it('caps the provider text at 300 characters', async () => {
    const r = await rig({ status: 'error', error: 'x'.repeat(2000) })
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
    })
    const parsed = z.object({ error: z.string() }).parse(out)
    expect(parsed.error.length).toBeLessThanOrEqual(300)
  })

  it('a thrown hub error is answered with code and status only', async () => {
    const r = await rig(new Error(`boom ${SECRET}`))
    const id = await drop(r, SECRET)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
      secretDrops: [{ dropId: id }],
    })
    expect(JSON.stringify(out)).not.toContain(SECRET)
    expect(JSON.stringify(out)).not.toContain('boom')
  })

  it('a form with no probe field answers "no probe available"', async () => {
    const r = await rig({ status: 'ok' }, false)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
    })
    expect(JSON.stringify(out)).toContain('no probe available')
    expect(r.hub.calls.some((c) => c.path === 'deviceManager.testCreationField')).toBe(false)
  })

  it('deviceId mode maps probeStreams rows and carries no URL', async () => {
    const r = await rig({ status: 'ok' })
    const out = await configureCameraProbe(r.ctx, { deviceId: 7 })
    expect(out).toMatchObject({
      status: 'ok',
      streams: [
        { streamId: 'main', width: 3840, height: 2160, codec: 'h265', fps: 25 },
        { streamId: 'sub' },
      ],
    })
    expect(r.hub.calls.find((c) => c.path === 'deviceManager.probeStreams')?.input).toEqual({
      deviceId: 7,
    })
  })

  it('refuses a session that is not admin-scoped', async () => {
    const r = await rig({ status: 'ok' })
    const out = await configureCameraProbe(await asProtectedTier(r.ctx), {
      deviceId: 7,
    })
    expect(out).toMatchObject({ status: 'refused' })
    expect(r.hub.calls).toEqual([])
  })

  it('BINDING: a candidate refuses params that replace its scanned address, and the hub is never called', async () => {
    const r = await rig({ status: 'ok' })
    const id = await drop(r, SECRET)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
      params: { host: '198.51.100.99' },
      secretDrops: [{ dropId: id }],
    })
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('host')
    expect(r.hub.calls.some((c) => c.path === 'deviceManager.testCreationField')).toBe(false)
  })

  it('BINDING: a candidate refuses ANY routing key in params, prefilled or not, and the hub is never called', async () => {
    const r = await rig({ status: 'ok' })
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
      const out = await configureCameraProbe(r.ctx, {
        candidateId: 'provider-reolink::a',
        params: {
          [key]: key === 'https' || key === 'allowSelfSigned' ? key === 'allowSelfSigned' : '9',
        },
        secretDrops: [{ dropId: id }],
      })
      expect(out, key).toMatchObject({ status: 'refused' })
      expect(JSON.stringify(out), key).toContain(key)
      expect(JSON.stringify(out), key).toContain('manual')
    }
    expect(r.hub.calls.some((c) => c.path === 'deviceManager.testCreationField')).toBe(false)
  })

  it('a candidate probe accepts the allow-listed keys (channel, username)', async () => {
    const r = await rig({ status: 'ok' })
    const id = await drop(r, SECRET)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
      params: { channel: '2', username: 'viewer' },
      secretDrops: [{ dropId: id }],
    })
    expect(out).toMatchObject({ status: 'ok' })
  })

  it('a candidate probe with a drop says where it sent the password (sendsTo), without the password', async () => {
    const r = await rig({ status: 'ok' })
    const id = await drop(r, SECRET)
    const out = await configureCameraProbe(r.ctx, {
      candidateId: 'provider-reolink::a',
      params: { channel: '2' },
      secretDrops: [{ dropId: id }],
    })
    expect(out).toMatchObject({
      status: 'ok',
      sendsTo: { host: '192.0.2.10', channel: '2' },
    })
    expect(JSON.stringify(out)).not.toContain(SECRET)
  })

  it('BINDING: a manual probe with a drop is only previewed until the operator confirms, and the preview shows the address', async () => {
    const r = await rig({ status: 'ok', labels: ['Lens 1'] })
    const id = await drop(r, SECRET)
    const args = {
      manual: { addonId: 'provider-reolink', config: { host: '198.51.100.7' } },
      secretDrops: [{ dropId: id }],
    }
    const dry = await configureCameraProbe(r.ctx, args)
    expect(dryRunOf(dry).token).toBeDefined()
    expect(JSON.stringify(dry)).toContain('198.51.100.7')
    expect(JSON.stringify(dry)).not.toContain(SECRET)
    expect(r.hub.calls.some((c) => c.path === 'deviceManager.testCreationField')).toBe(false)
    const done = await configureCameraProbe(r.ctx, args, dryRunOf(dry).token)
    expect(done).toMatchObject({
      status: 'executed',
      result: { status: 'ok' },
    })
    const call = r.hub.calls.find((c) => c.path === 'deviceManager.testCreationField')
    expect(JSON.stringify(call?.input)).toContain('198.51.100.7')
    expect(JSON.stringify(call?.input)).toContain(SECRET)
  })

  it('BINDING: a manual probe with no drop stays ungated', async () => {
    const r = await rig({ status: 'ok' })
    const out = await configureCameraProbe(r.ctx, {
      manual: { addonId: 'provider-reolink', config: { host: '198.51.100.7' } },
    })
    expect(out).toMatchObject({ status: 'ok' })
  })

  it('needs exactly one of candidateId, manual, deviceId', async () => {
    const r = await rig({ status: 'ok' })
    expect(await configureCameraProbe(r.ctx, {})).toMatchObject({
      status: 'refused',
    })
  })
})

describe('scrubDropValues', () => {
  const TRICKY = `p w'&!*"<x>/`
  it('removes the form-encoded, lowercase-hex, JSON, HTML and reserved-character forms too', () => {
    const uri = encodeURIComponent(TRICKY)
    const reserved = uri.replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    const forms = [
      TRICKY,
      uri,
      reserved,
      reserved.toLowerCase(),
      uri.replace(/%20/g, '+'),
      reserved.replace(/%20/g, '+'),
      JSON.stringify(TRICKY).slice(1, -1),
      TRICKY.replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;'),
    ]
    for (const variant of forms) {
      const out = scrubDropValues(`reason: ${variant} end`, [TRICKY])
      expect(out).not.toContain(variant)
      expect(out).toContain('end')
    }
  })

  it('removes the tilde, JSON \\u escapes, numeric and named HTML entities and mixed-case hex', () => {
    const PW = `a~b&c"d'e/f+g`
    const hexMixed = (v: string) =>
      Array.from(v)
        .map((c, i) => {
          if (/[A-Za-z0-9]/.test(c)) return c
          const h = `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`
          return i % 2 === 0 ? h.toUpperCase() : h.toLowerCase()
        })
        .join('')
    const uni = (v: string, up: boolean) =>
      Array.from(v)
        .map((c) => {
          const h = c.charCodeAt(0).toString(16).padStart(4, '0')
          return `\\u${up ? h.toUpperCase() : h}`
        })
        .join('')
    const ent = (v: string, mode: 'dec' | 'hex' | 'HEX') =>
      Array.from(v)
        .map((c) => {
          const n = c.charCodeAt(0)
          return mode === 'dec'
            ? `&#${n};`
            : mode === 'hex'
              ? `&#x${n.toString(16)};`
              : `&#X${n.toString(16).toUpperCase()};`
        })
        .join('')
    const forms = [
      PW.replace(/~/g, '%7E'),
      PW.replace(/~/g, '%7e'),
      hexMixed(PW),
      uni(PW, false),
      uni(PW, true),
      ent(PW, 'dec'),
      ent(PW, 'hex'),
      ent(PW, 'HEX'),
      PW.replace(/"/g, '&#34;').replace(/'/g, '&apos;'),
    ]
    for (const variant of forms) {
      const out = scrubDropValues(`reason: ${variant} end`, [PW])
      expect(out, variant).not.toContain(variant)
      expect(out).toContain('end')
    }
  })

  it('bounds a hostile message before scrubbing, so it returns fast and the cap holds', () => {
    const PW = 'a&b"c\'d'
    const hostile = `&#${'0'.repeat(200000)}`
    const started = Date.now()
    const out = scrubDropValues(hostile, [PW])
    expect(Date.now() - started).toBeLessThan(1000)
    expect(out.length).toBeLessThanOrEqual(300)
  })

  it('removes raw, URI-encoded and base64 forms, then caps', () => {
    const text = `a ${SECRET} b ${encodeURIComponent(SECRET)} c ${Buffer.from(SECRET).toString('base64')} ${'z'.repeat(400)}`
    const out = scrubDropValues(text, [SECRET])
    expect(out).not.toContain(SECRET)
    expect(out).not.toContain(encodeURIComponent(SECRET))
    expect(out.length).toBeLessThanOrEqual(300)
  })
})
