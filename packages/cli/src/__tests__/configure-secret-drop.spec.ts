/**
 * D1143: a secret reaches the hub through a local file, never through the conversation. The value is
 * pasted into a 0600 file, read by the MCP and written by the MCP; nothing a tool returns, the gate
 * audits or an error carries is built from it.
 */
import { MutationGate, type AuditRecord } from '@dominevo/develop'
import { access, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { applySecret, requestSecret, withheldIfEchoed } from '../mcp/configure-secret-drop.js'
import { secretRequired } from '../mcp/configure-support.js'
import type { McpContext } from '../mcp/context.js'
import { DROP_MARKER, openerFor, parseDrop } from '../mcp/secret-drop.js'
import { dryRunOf } from './configure-fixtures.js'
import { fakeHub, type FakeHub } from './ops-fake-hub.js'

const SECRET = 'https://hooks.example.test/in/AbC123-the-value'

const FORM = {
  sections: [
    {
      id: 's',
      fields: [
        { type: 'text', key: 'method', label: 'Method' },
        { type: 'password', key: 'url', label: 'Endpoint URL' },
        { type: 'password', key: 'privateKey', label: 'Key', multiline: false },
      ],
    },
  ],
}

const REQUEST = {
  kind: 'instance',
  addonId: 'notifiers',
  instanceId: 'wh-1',
  field: 'url',
} as const

interface Rig {
  readonly hub: FakeHub
  readonly ctx: McpContext
  readonly audit: AuditRecord[]
  readonly opened: string[]
}

async function rig(extra: { [path: string]: unknown } = {}): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'drop-spec-'))
  const hub = fakeHub({
    'integrationInstances.instanceFormSchema': FORM,
    'integrationInstances.updateInstance': { ok: true },
    ...extra,
  })
  const audit: AuditRecord[] = []
  const opened: string[] = []
  const ctx: McpContext = {
    ...hub.ctx,
    gate: new MutationGate({ allowMutations: true, audit: (r) => audit.push(r) }),
    secretDrop: {
      dir,
      open: async (path) => {
        opened.push(path)
        return true
      },
    },
  }
  return { hub, ctx, audit, opened }
}

async function requested(r: Rig): Promise<{ dropId: string; path: string }> {
  const out = await requestSecret(r.ctx, REQUEST)
  const parsed = z
    .object({ status: z.literal('ok'), dropId: z.string(), path: z.string() })
    .parse(out)
  return parsed
}

async function paste(path: string, value: string): Promise<void> {
  const current = await readFile(path, 'utf8')
  await writeFile(path, `${current}${value}\n`)
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const everything = (r: Rig, ...results: unknown[]): string =>
  JSON.stringify([results, r.audit, r.hub.calls.filter((c) => c.method === 'GET')])

describe('configure_secret_request', () => {
  it('creates a private 0600 file whose header names hub, entry and field, and opens it', async () => {
    const r = await rig()
    const drop = await requested(r)
    const info = await stat(drop.path)
    expect(info.mode & 0o777).toBe(0o600)
    expect((await stat(join(drop.path, '..'))).mode & 0o777).toBe(0o700)
    const body = await readFile(drop.path, 'utf8')
    expect(body).toContain('https://hub.example.test')
    expect(body).toContain('instance "wh-1" of addon "notifiers"')
    expect(body).toContain('Endpoint URL (url)')
    expect(r.opened).toEqual([drop.path])
  })

  it('refuses a field that is not a secret of the entry', async () => {
    const r = await rig()
    const out = await requestSecret(r.ctx, { ...REQUEST, field: 'method' })
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('secret fields: url, privateKey')
  })

  it('needs an admin session', async () => {
    const r = await rig()
    const demoted = fakeHub({}, 'protected')
    const out = await requestSecret({ ...r.ctx, hub: demoted.ctx.hub }, REQUEST)
    expect(out).toMatchObject({ status: 'refused' })
  })
})

describe('configure_secret_apply', () => {
  it('writes the pasted value to the hub, deletes the file, and answers only "set"', async () => {
    const r = await rig()
    const drop = await requested(r)
    await paste(drop.path, SECRET)
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    expect(JSON.stringify(dry.describe)).toContain('"state":"filled"')
    const done = await applySecret(r.ctx, { dropId: drop.dropId }, dry.token)
    expect(done).toMatchObject({ status: 'executed', result: { outcome: 'set', field: 'url' } })
    const write = r.hub.calls.find((c) => c.path === 'integrationInstances.updateInstance')
    expect(write?.input).toEqual({
      addonId: 'notifiers',
      id: 'wh-1',
      values: { url: SECRET },
    })
    expect(await exists(drop.path)).toBe(false)
    expect(everything(r, dry, done)).not.toContain('AbC123')
    // The drop is single-use.
    expect(await applySecret(r.ctx, { dropId: drop.dropId }, undefined)).toMatchObject({
      status: 'refused',
    })
  })

  it('treats the unchanged template as empty and keeps the file so the user can still paste', async () => {
    const r = await rig()
    const drop = await requested(r)
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('"state":"empty"')
    // Pasted at preview time, then emptied again before the confirm: the execute re-reads.
    await paste(drop.path, SECRET)
    const armed = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    await writeFile(drop.path, `${DROP_MARKER}\n`)
    const done = await applySecret(r.ctx, { dropId: drop.dropId }, armed.token)
    expect(done).toMatchObject({ status: 'executed', result: { outcome: 'empty' } })
    expect(await exists(drop.path)).toBe(true)
    expect(r.hub.calls.some((c) => c.path === 'integrationInstances.updateInstance')).toBe(false)
  })

  it('answers unreadable when a single-line field holds several lines, and keeps the file', async () => {
    const r = await rig()
    const drop = await requested(r)
    await paste(drop.path, 'line one\nline two')
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    expect(JSON.stringify(dry.describe)).toContain('unreadable')
    expect(dry.token).toBeUndefined()
    expect(await exists(drop.path)).toBe(true)
  })

  it('refuses on another hub and deletes the file', async () => {
    const r = await rig()
    const drop = await requested(r)
    await paste(drop.path, SECRET)
    const outcome = await r.ctx.hub()
    if (!outcome.ok) throw new Error('fake hub has a session')
    const elsewhere: McpContext = {
      ...r.ctx,
      hub: async () => ({
        ok: true,
        connection: { ...outcome.connection, server: 'https://other.example.test' },
      }),
    }
    const out = await applySecret(elsewhere, { dropId: drop.dropId }, undefined)
    expect(out).toMatchObject({ status: 'refused' })
    expect(await exists(drop.path)).toBe(false)
    expect(r.hub.calls.some((c) => c.path === 'integrationInstances.updateInstance')).toBe(false)
  })

  it('an expired drop is refused and shredded', async () => {
    let clock = 1_000_000
    const r = await rig()
    const ctx: McpContext = {
      ...r.ctx,
      secretDrop: { ...r.ctx.secretDrop, now: () => clock, ttlMs: 60_000 },
    }
    const out = await requestSecret(ctx, REQUEST)
    const drop = z.object({ dropId: z.string(), path: z.string() }).parse(out)
    await paste(drop.path, SECRET)
    clock += 61_000
    expect(await applySecret(ctx, { dropId: drop.dropId }, undefined)).toMatchObject({
      status: 'refused',
    })
    expect(await exists(drop.path)).toBe(false)
  })

  it('a hub that echoes the value in its error does not leak it into the result, the audit or any call log', async () => {
    const r = await rig({
      'integrationInstances.updateInstance': (input: unknown) => {
        throw new Error(`invalid url ${JSON.stringify(input)}`)
      },
    })
    const drop = await requested(r)
    await paste(drop.path, SECRET)
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    const done = await applySecret(r.ctx, { dropId: drop.dropId }, dry.token)
    expect(done).toMatchObject({ status: 'executed', result: { outcome: 'rejected' } })
    expect(everything(r, dry, done)).not.toContain('AbC123')
    expect(await exists(drop.path)).toBe(true)
  })

  it('writes a device secret through the device config door', async () => {
    const r = await rig({
      'deviceManager.getSettingsSchema': FORM,
      'deviceManager.updateConfig': { success: true },
    })
    const out = await requestSecret(r.ctx, { kind: 'device', deviceId: 42, field: 'url' })
    const drop = z.object({ dropId: z.string(), path: z.string() }).parse(out)
    await paste(drop.path, SECRET)
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    await applySecret(r.ctx, { dropId: drop.dropId }, dry.token)
    expect(r.hub.calls.find((c) => c.path === 'deviceManager.updateConfig')?.input).toEqual({
      deviceId: 42,
      values: { url: SECRET },
    })
  })
})

describe('the drop file', () => {
  it('a value that starts with # survives, CRLF is trimmed, the template alone is empty', () => {
    const head = `# header\n${DROP_MARKER}\n`
    expect(parseDrop(head, false)).toEqual({ state: 'empty' })
    expect(parseDrop(`${head}#hash-first\r\n`, false)).toEqual({
      state: 'filled',
      value: '#hash-first',
    })
    expect(parseDrop('no marker here', false)).toMatchObject({ state: 'unreadable' })
  })

  it('allows several lines only for a multi-line field', () => {
    const body = `${DROP_MARKER}\nA\nB\n`
    expect(parseDrop(body, true)).toEqual({ state: 'filled', value: 'A\nB' })
    expect(parseDrop(body, false)).toMatchObject({ state: 'unreadable' })
  })

  it('opens per OS, and only a path when a Linux session has no display', () => {
    expect(openerFor('/p', 'darwin', {})?.cmd).toBe('open')
    expect(openerFor('/p', 'win32', {})?.cmd).toBe('cmd')
    expect(openerFor('/p', 'linux', { DISPLAY: ':0' })?.cmd).toBe('xdg-open')
    expect(openerFor('/p', 'linux', {})).toBeNull()
  })

  it('withholds a hub message that repeats the value, raw or escaped', () => {
    expect(withheldIfEchoed(`bad ${SECRET}`, SECRET)).not.toContain('AbC123')
    expect(withheldIfEchoed('bad "q"', 'say "q"')).toBe('bad "q"')
    expect(withheldIfEchoed(`x ${JSON.stringify('a"b').slice(1, -1)}`, 'a"b')).not.toContain(
      'a\\"b',
    )
  })
})

describe('secret-required points to the drop first', () => {
  const field = {
    key: 'url',
    label: 'Endpoint URL',
    type: 'password',
    required: true,
    secret: true,
    description: null,
    options: null,
    default: undefined,
  }

  it('names configure_secret_request with the exact call, the admin UI stays the alternative', () => {
    const need = secretRequired(field, 'https://hub.example.test/notifications', 'Hook', {
      kind: 'instance',
      addonId: 'notifiers',
      instanceId: 'wh-1',
    })
    expect(need.request).toEqual({
      tool: 'configure_secret_request',
      arguments: { kind: 'instance', addonId: 'notifiers', instanceId: 'wh-1', field: 'url' },
    })
    expect(need.how[0]).toContain('configure_secret_request')
    expect(need.how[1]).toContain('Or, in the admin UI')
  })
})
