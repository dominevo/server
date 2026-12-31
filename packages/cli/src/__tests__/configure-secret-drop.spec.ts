/**
 * D1143: a secret reaches the hub through a local file, never through the conversation. The value is
 * pasted into a 0600 file, read by the MCP and written by the MCP; nothing a tool returns, the gate
 * audits or an error carries is built from it.
 */
import { HubRpcError, MutationGate, type AuditRecord } from '@dominevo/develop'
import { EventEmitter } from 'node:events'
import {
  chmod,
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { applySecret, requestSecret, resolveDrops } from '../mcp/configure-secret-drop.js'
import { secretRequired } from '../mcp/configure-support.js'
import type { McpContext } from '../mcp/context.js'
import {
  DROP_MARKER,
  SecretDropStore,
  dropTemplate,
  headerText,
  hookProcessCleanup,
  openerFor,
  parseDrop,
} from '../mcp/secret-drop.js'
import { dryRunOf, signedInAs } from './configure-fixtures.js'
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
  return { hub, ctx, audit, opened }
}

/** The path is never in the result: the test learns it from the opener, as the user's editor would. */
async function requested(r: Rig): Promise<{ dropId: string; path: string }> {
  const out = await requestSecret(r.ctx, REQUEST)
  const parsed = z.object({ status: z.literal('ok'), dropId: z.string() }).parse(out)
  const path = r.opened.at(-1)
  if (path === undefined) throw new Error('the editor was not opened')
  return { dropId: parsed.dropId, path }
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

  it('always returns the absolute file path, and claims the editor only when one was launched', async () => {
    const r = await rig()
    const out = z
      .object({ path: z.string(), opened: z.boolean(), next: z.string() })
      .parse(await requestSecret(r.ctx, REQUEST))
    expect(out.path).toBe(r.opened[0])
    expect(out.opened).toBe(true)
    expect(out.next).toContain('was opened in your editor')
    const closed: McpContext = {
      ...r.ctx,
      secretDrop: { ...r.ctx.secretDrop, open: async () => false },
    }
    const shown = z
      .object({ path: z.string(), opened: z.boolean(), next: z.string() })
      .parse(await requestSecret(closed, REQUEST))
    expect(shown.path).toContain('.txt')
    expect(shown.opened).toBe(false)
    expect(shown.next).not.toContain('opened in your editor')
    expect(shown.next).toContain(shown.path)
  })

  it('describes the input shape and every parameter in the tool listing', async () => {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
    const { registerSecretDropTools } = await import('../mcp/configure-secret-drop.js')
    const server = new McpServer({ name: 't', version: '0' })
    const r = await rig()
    registerSecretDropTools(server, r.ctx)
    const tools = Reflect.get(server, '_registeredTools') as {
      [name: string]: { description?: string; inputSchema?: z.ZodType }
    }
    const tool = tools['configure_secret_request']
    expect(tool?.description).toContain('"instance" | "device"')
    expect(tool?.description).toContain('addonId')
    const schema = z.toJSONSchema(tool?.inputSchema ?? z.never())
    const props = Reflect.get(schema, 'properties') as {
      [k: string]: { description?: string }
    }
    for (const key of ['kind', 'addonId', 'instanceId', 'deviceId', 'field']) {
      expect(props[key]?.description, key).toBeTruthy()
    }
  })

  it('points a device secret to the admin UI and writes nothing', async () => {
    const r = await rig({
      'localNetwork.getAddresses': {
        roles: { appConnections: { resolved: ['https://hub.example.test'] } },
      },
    })
    const out = await requestSecret(r.ctx, {
      kind: 'device',
      deviceId: 42,
      field: 'url',
    })
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('set this one in the admin UI: https://hub.example.test/')
    expect(JSON.stringify(out)).toContain('42')
    expect(r.hub.calls.some((c) => c.path === 'deviceManager.updateConfig')).toBe(false)
    expect(r.opened).toEqual([])
  })

  it('refuses when the drop directory is a link, and chmods nothing through it', async () => {
    const r = await rig()
    const target = await mkdtemp(join(tmpdir(), 'drop-link-target-'))
    await chmod(target, 0o755)
    const holder = await mkdtemp(join(tmpdir(), 'drop-link-'))
    const link = join(holder, 'drop')
    await symlink(target, link)
    const linked: McpContext = {
      ...r.ctx,
      secretDrop: { ...r.ctx.secretDrop, dir: link },
    }
    const out = await requestSecret(linked, REQUEST)
    expect(out).toMatchObject({ status: 'refused' })
    expect((await stat(target)).mode & 0o777).toBe(0o755)
    expect(await readdir(target)).toEqual([])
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
    expect(done).toMatchObject({
      status: 'executed',
      result: { outcome: 'set', field: 'url' },
    })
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

  it('a confirmation works only for the login that saw the preview', async () => {
    const r = await rig()
    const drop = await requested(r)
    await paste(drop.path, SECRET)
    const anna = await signedInAs(r.ctx, { username: 'anna' })
    const dry = dryRunOf(await applySecret(anna, { dropId: drop.dropId }, undefined))
    const bruno = await signedInAs(r.ctx, { username: 'bruno' })
    const out = await applySecret(bruno, { dropId: drop.dropId }, dry.token)
    expect(out).toMatchObject({ status: 'refused' })
    expect(r.hub.calls.filter((c) => c.method === 'POST')).toEqual([])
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
    expect(done).toMatchObject({
      status: 'executed',
      result: { outcome: 'empty' },
    })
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
        connection: {
          ...outcome.connection,
          server: 'https://other.example.test',
        },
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
    const id = z.object({ dropId: z.string() }).parse(out)
    const drop = { dropId: id.dropId, path: r.opened.at(-1) ?? '' }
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
    expect(done).toMatchObject({
      status: 'executed',
      result: { outcome: 'rejected' },
    })
    expect(everything(r, dry, done)).not.toContain('AbC123')
    expect(await exists(drop.path)).toBe(true)
  })

  it('a rejected write answers with the hub code and status and a fixed sentence, never the hub message', async () => {
    // A message that does NOT contain the value (a transformed echo) must not come back either.
    const r = await rig({
      'integrationInstances.updateInstance': new HubRpcError(
        'bad value QWJDMTIzLXRoZS12YWx1ZQ==',
        'BAD_REQUEST',
        'integrationInstances.updateInstance',
        400,
      ),
    })
    const drop = await requested(r)
    await paste(drop.path, SECRET)
    const dry = dryRunOf(await applySecret(r.ctx, { dropId: drop.dropId }, undefined))
    const done = await applySecret(r.ctx, { dropId: drop.dropId }, dry.token)
    const text = JSON.stringify(done)
    expect(text).toContain('BAD_REQUEST')
    expect(text).toContain('400')
    expect(text).not.toContain('QWJDMTIz')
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
    expect(parseDrop('no marker here', false)).toMatchObject({
      state: 'unreadable',
    })
  })

  it('allows several lines only for a multi-line field', () => {
    const body = `${DROP_MARKER}\nA\nB\n`
    expect(parseDrop(body, true)).toEqual({ state: 'filled', value: 'A\nB' })
    expect(parseDrop(body, false)).toMatchObject({ state: 'unreadable' })
  })

  it('opens per OS, and only a path when a Linux session has no display', () => {
    expect(openerFor('/p', 'darwin', {})?.cmd).toBe('open')
    expect(openerFor('/p', 'win32', {})).toEqual({
      cmd: 'explorer.exe',
      args: ['/p'],
    })
    expect(openerFor('/p', 'linux', { DISPLAY: ':0' })?.cmd).toBe('xdg-open')
    expect(openerFor('/p', 'linux', {})).toBeNull()
  })
})

describe('the drop store hardening', () => {
  const INPUT = {
    hub: 'https://hub.example.test',
    target: { kind: 'instance', addonId: 'a', instanceId: 'i' },
    field: 'url',
    fieldLabel: 'URL',
    entryLabel: 'entry',
    multiline: false,
  } as const

  async function store(dir: string): Promise<SecretDropStore> {
    return new SecretDropStore({ dir, open: async () => true })
  }

  it('sweeps the leftovers of a crashed run when a store is created', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'drop-sweep-'))
    await writeFile(join(dir, 'left-over.txt'), `${DROP_MARKER}\n${SECRET}\n`)
    await store(dir)
    expect(await readdir(dir)).toEqual([])
  })

  it('does not sweep through a link', async () => {
    const target = await mkdtemp(join(tmpdir(), 'drop-sweep-target-'))
    await writeFile(join(target, 'keep.txt'), 'kept')
    const holder = await mkdtemp(join(tmpdir(), 'drop-sweep-link-'))
    const link = join(holder, 'drop')
    await symlink(target, link)
    await store(link)
    expect(await readdir(target)).toEqual(['keep.txt'])
  })

  it('removes the live drops on SIGTERM and SIGINT and raises the signal again', async () => {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      const dir = await mkdtemp(join(tmpdir(), 'drop-signal-'))
      const live = await store(dir)
      const drop = await live.create(INPUT)
      const proc = Object.assign(new EventEmitter(), {
        pid: 4242,
        kill: (pid: number, sig: string) => kills.push(`${pid}:${sig}`),
      })
      const kills: string[] = []
      hookProcessCleanup(proc)
      proc.emit(signal)
      expect(await exists(drop.path)).toBe(false)
      expect(kills).toEqual([`4242:${signal}`])
    }
  })

  it('reads nothing through a symlink, a group-readable file or a directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'drop-read-'))
    const live = await store(dir)
    const drop = await live.create({ ...INPUT })
    await writeFile(drop.path, `${DROP_MARKER}\n${SECRET}\n`)
    expect(await live.read(drop)).toMatchObject({ state: 'filled' })

    await chmod(drop.path, 0o644)
    expect(await live.read(drop)).toMatchObject({ state: 'unreadable' })
    await chmod(drop.path, 0o600)

    const elsewhere = join(dir, 'elsewhere')
    await writeFile(elsewhere, `${DROP_MARKER}\n${SECRET}\n`, { mode: 0o600 })
    const linked = await live.create({ ...INPUT })
    const { unlink } = await import('node:fs/promises')
    await unlink(linked.path)
    await symlink(elsewhere, linked.path)
    expect(await live.read(linked)).toMatchObject({ state: 'unreadable' })
    // Discarding a link removes the name, never the file it points to.
    await live.discard(linked.id)
    expect(await readFile(elsewhere, 'utf8')).toContain('AbC123')

    const asDir = await live.create({ ...INPUT })
    await unlink(asDir.path)
    await mkdir(asDir.path)
    expect(await live.read(asDir)).toMatchObject({ state: 'unreadable' })
  })

  it('writes a hub-supplied label as one header line', () => {
    expect(headerText('a\nb\r\u2028c\u0007d')).toBe('a b  c d')
    const body = dropTemplate(
      {
        hub: 'https://h',
        entryLabel: 'x\n# injected',
        field: 'f',
        fieldLabel: `l\n${DROP_MARKER}\nv`,
      },
      60_000,
    )
    expect(body.split('\n').filter((line) => line === DROP_MARKER)).toHaveLength(1)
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
      arguments: {
        kind: 'instance',
        addonId: 'notifiers',
        instanceId: 'wh-1',
        field: 'url',
      },
    })
    expect(need.how[0]).toContain('configure_secret_request')
    expect(need.how[1]).toContain('Or, in the admin UI')
  })

  it('a secret refusal with no entry yet still names configure_secret_request', () => {
    const need = secretRequired(field, 'https://hub.example.test:4443/notifications', 'Hook')
    const text = need.how.join('\n')
    expect(text).toContain('configure_secret_request')
    expect(text).toContain('https://hub.example.test:4443/notifications')
  })
})

const CREATION_FORM = {
  sections: [
    {
      id: 's',
      fields: [
        { type: 'text', key: 'host', label: 'Host' },
        { type: 'password', key: 'password', label: 'Password' },
      ],
    },
  ],
}

const CREATION = {
  kind: 'device-creation',
  addonId: 'provider-reolink',
  field: 'password',
} as const

describe('a device-creation drop', () => {
  const creationRig = (): Promise<Rig> => rig({ 'deviceManager.getCreationSchema': CREATION_FORM })

  it('is requested for a secret field of the provider creation form, bound to (provider, type, field)', async () => {
    const r = await creationRig()
    const out = z
      .object({ status: z.literal('ok'), dropId: z.string() })
      .parse(await requestSecret(r.ctx, CREATION))
    expect(r.hub.calls.find((c) => c.path === 'deviceManager.getCreationSchema')?.input).toEqual({
      addonId: 'provider-reolink',
      type: 'camera',
    })
    const body = await readFile(r.opened[0] ?? '', 'utf8')
    expect(body).toContain('camera of addon "provider-reolink"')
    expect(out.dropId).not.toBe('')
  })

  it('refuses a non-secret field', async () => {
    const r = await creationRig()
    const out = await requestSecret(r.ctx, { ...CREATION, field: 'host' })
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('not a secret field')
    expect(r.opened).toEqual([])
  })

  it('kind "device" is still sent to the admin UI', async () => {
    const r = await creationRig()
    const out = await requestSecret(r.ctx, {
      kind: 'device',
      deviceId: 3,
      field: 'password',
    })
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('admin UI')
    expect(r.opened).toEqual([])
  })

  it('configure_secret_apply refuses it and keeps the file', async () => {
    const r = await creationRig()
    const out = z.object({ dropId: z.string() }).parse(await requestSecret(r.ctx, CREATION))
    const path = r.opened.at(-1) ?? ''
    await paste(path, 'pw-from-the-user')
    const applied = await applySecret(r.ctx, { dropId: out.dropId }, undefined)
    expect(applied).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(applied)).toContain('configure_camera_adopt')
    expect(r.hub.calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(await exists(path)).toBe(true)
  })

  it('an https hub is judged on its parsed protocol, not on how the address is spelled', async () => {
    const r = await creationRig()
    const outcome = await r.ctx.hub()
    if (!outcome.ok) throw new Error('no hub')
    const shouting: McpContext = {
      ...r.ctx,
      hub: async () => ({
        ok: true,
        connection: { ...outcome.connection, server: 'HTTPS://hub.example.test' },
      }),
    }
    const out = z.object({ dropId: z.string() }).parse(await requestSecret(shouting, CREATION))
    await paste(r.opened.at(-1) ?? '', 'pw-from-the-user')
    const conn = await shouting.hub()
    if (!conn.ok) throw new Error('no hub')
    const resolved = await resolveDrops(shouting, conn.connection, [{ dropId: out.dropId }])
    expect(resolved.ok).toBe(true)
  })

  it('an http: hub refuses the drop and destroys it', async () => {
    const r = await creationRig()
    const outcome = await r.ctx.hub()
    if (!outcome.ok) throw new Error('no hub')
    const http: McpContext = {
      ...r.ctx,
      hub: async () => ({
        ok: true,
        connection: {
          ...outcome.connection,
          server: 'http://hub.example.test',
        },
      }),
    }
    const out = z.object({ dropId: z.string() }).parse(await requestSecret(http, CREATION))
    const path = r.opened.at(-1) ?? ''
    await paste(path, 'pw-from-the-user')
    const conn = await http.hub()
    if (!conn.ok) throw new Error('no hub')
    const resolved = await resolveDrops(http, conn.connection, [{ dropId: out.dropId }])
    expect(resolved.ok).toBe(false)
    expect(JSON.stringify(resolved)).toContain('TLS')
    expect(await exists(path)).toBe(false)
  })

  it('resolves several drops of one batch, and refuses a drop of another hub', async () => {
    const r = await creationRig()
    const a = z.object({ dropId: z.string() }).parse(await requestSecret(r.ctx, CREATION))
    const conn = await r.ctx.hub()
    if (!conn.ok) throw new Error('no hub')
    const ok = await resolveDrops(r.ctx, conn.connection, [{ dropId: a.dropId }])
    expect(ok.ok).toBe(true)
    const elsewhere = {
      ...conn.connection,
      server: 'https://other.example.test',
    }
    const refused = await resolveDrops(r.ctx, elsewhere, [{ dropId: a.dropId }])
    expect(refused.ok).toBe(false)
    expect(await exists(r.opened.at(-1) ?? '')).toBe(false)
  })
})
