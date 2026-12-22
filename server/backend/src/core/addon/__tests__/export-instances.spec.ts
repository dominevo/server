/**
 * An assistant creates an EXPORT instance (planning#1455): the form is read, a secret is never a
 * value, a form that needs one is refused with a pointer to the admin UI, and the create goes
 * through the addon's own path. Fakes only.
 */
import type { ConfigField, ConfigUISchema, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createExportInstance,
  type ExportInstanceDeps,
  type ExportInstanceProvider,
  listExportInstanceKinds,
  previewExportInstance,
} from '../export-instances.js'

const OPEN_FORM: ConfigUISchema = {
  sections: [
    {
      id: 'main',
      title: 'Main',
      fields: [
        { type: 'text', key: 'host', label: 'Host' },
        { type: 'number', key: 'port', label: 'Port' },
      ],
    },
  ],
}

function formWith(...fields: ConfigField[]): ConfigUISchema {
  return { sections: [{ id: 'main', title: 'Main', fields }] }
}

interface FakeOptions {
  readonly form?: ConfigUISchema
  readonly instanceMode?: 'single' | 'multiple'
  readonly kinds?: readonly { id: string; functionCap: string }[]
  readonly existing?: readonly { id: string; name: string; kind: string }[]
  readonly enableFails?: string
}

function fakeProvider(options: FakeOptions = {}) {
  const created: unknown[] = []
  const enabled: unknown[] = []
  const provider: ExportInstanceProvider = {
    describe: async () => ({
      role: 'services',
      instanceMode: options.instanceMode ?? 'multiple',
      kind: 'destination',
      canTest: false,
      kinds: (options.kinds ?? [{ id: 'homes', functionCap: 'device-export' }]).map((k) => ({
        id: k.id,
        label: `Label ${k.id}`,
        functionCap: k.functionCap,
      })),
    }),
    instanceFormSchema: async () => options.form ?? OPEN_FORM,
    listInstances: async () =>
      (options.existing ?? []).map((e) => ({ ...e, configured: true, formValues: {} })),
    createInstance: async (input) => {
      created.push(input)
      return { id: 'new_1' }
    },
    setInstanceEnabled: async (input) => {
      if (options.enableFails !== undefined) throw new Error(options.enableFails)
      enabled.push(input)
      return { ok: true as const }
    },
  }
  return { provider, created, enabled }
}

function depsOf(
  provider: ExportInstanceProvider,
  addonId = 'export-alexa',
  logger?: IScopedLogger,
): ExportInstanceDeps {
  return {
    ...(logger !== undefined ? { logger } : {}),
    addonIds: () => [addonId, 'provider-hue'],
    providerOf: (id) => (id === addonId ? provider : null),
  }
}

describe('listExportInstanceKinds', () => {
  it('lists only kinds configured for device-export', async () => {
    const { provider } = fakeProvider({
      kinds: [
        { id: 'homes', functionCap: 'device-export' },
        { id: 'account', functionCap: 'broker' },
      ],
    })
    const kinds = await listExportInstanceKinds(depsOf(provider))
    expect(kinds.map((k) => k.kind)).toEqual(['homes'])
  })

  it('says why a form that requires a secret cannot be created by an assistant', async () => {
    const { provider } = fakeProvider({
      form: formWith({ type: 'password', key: 'token', label: 'Token', required: true }),
    })
    const [kind] = await listExportInstanceKinds(depsOf(provider))
    expect(kind?.blockedReason).toMatch(/admin UI/i)
    expect(kind?.fields.find((f) => f.key === 'token')?.secret).toBe(true)
  })
})

describe('createExportInstance', () => {
  it('creates and enables through the addon create path, with the plain values', async () => {
    const { provider, created, enabled } = fakeProvider()
    const result = await createExportInstance(depsOf(provider), {
      addonId: 'export-alexa',
      name: 'Living room',
      values: { host: 'h' },
    })
    expect(created).toEqual([{ name: 'Living room', kind: 'homes', values: { host: 'h' } }])
    expect(enabled).toEqual([{ id: 'new_1', enabled: true }])
    expect(result).toMatchObject({ id: 'new_1', kind: 'homes', enabled: true })
  })

  it('names the created id and says it is NOT enabled when the enable throws, and logs it', async () => {
    const { provider, created } = fakeProvider({ enableFails: 'store busy' })
    const errors: { message: string; extras: unknown }[] = []
    const logger: IScopedLogger = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (message, extras) => errors.push({ message, extras }),
      child: () => logger,
      withTags: () => logger,
    }
    const attempt = createExportInstance(depsOf(provider, 'export-alexa', logger), {
      addonId: 'export-alexa',
      name: 'Kitchen',
    })
    await expect(attempt).rejects.toThrow(/new_1.*NOT enabled/)
    await expect(attempt).rejects.toThrow(/do not create another/)
    expect(created).toHaveLength(1)
    expect(errors).toHaveLength(1)
    expect(errors[0]?.extras).toMatchObject({
      tags: { addonId: 'export-alexa' },
      meta: { instanceId: 'new_1' },
    })
  })

  it('refuses a value for a secret field and creates nothing', async () => {
    const { provider, created } = fakeProvider({
      form: formWith(
        { type: 'text', key: 'host', label: 'Host' },
        { type: 'password', key: 'token', label: 'Token' },
      ),
    })
    await expect(
      createExportInstance(depsOf(provider), {
        addonId: 'export-alexa',
        name: 'x',
        values: { token: 'hunter2' },
      }),
    ).rejects.toThrow(/secret/i)
    expect(created).toEqual([])
  })

  it('refuses a secret hidden behind a field that is not typed password but marked secret', async () => {
    const { provider, created } = fakeProvider({
      form: formWith({ type: 'textarea', key: 'privateKey', label: 'Key', secret: true }),
    })
    await expect(
      createExportInstance(depsOf(provider), {
        addonId: 'export-alexa',
        name: 'x',
        values: { privateKey: 'PEM' },
      }),
    ).rejects.toThrow(/secret/i)
    expect(created).toEqual([])
  })

  it('refuses a form that REQUIRES a secret, pointing to the admin UI', async () => {
    const { provider, created } = fakeProvider({
      form: formWith({ type: 'password', key: 'token', label: 'Token', required: true }),
    })
    await expect(
      createExportInstance(depsOf(provider), { addonId: 'export-alexa', name: 'x' }),
    ).rejects.toThrow(/admin UI/i)
    expect(created).toEqual([])
  })

  it('refuses a key the form does not declare', async () => {
    const { provider, created } = fakeProvider()
    await expect(
      createExportInstance(depsOf(provider), {
        addonId: 'export-alexa',
        name: 'x',
        values: { nope: 'v' },
      }),
    ).rejects.toThrow(/nope/)
    expect(created).toEqual([])
  })

  it('refuses a kind that is not an export, naming the admin UI', async () => {
    const { provider, created } = fakeProvider({
      kinds: [{ id: 'account', functionCap: 'broker' }],
    })
    await expect(
      createExportInstance(depsOf(provider), { addonId: 'export-alexa', name: 'x' }),
    ).rejects.toThrow(/not an export/i)
    expect(created).toEqual([])
  })

  it('refuses an addon that is not one of the known providers', async () => {
    const { provider } = fakeProvider()
    await expect(
      createExportInstance(depsOf(provider), { addonId: 'provider-hue', name: 'x' }),
    ).rejects.toThrow(/provider-hue/)
  })

  it('refuses a second instance of a single-instance addon', async () => {
    const { provider, created } = fakeProvider({
      instanceMode: 'single',
      existing: [{ id: 'a', name: 'A', kind: 'homes' }],
    })
    await expect(
      createExportInstance(depsOf(provider), { addonId: 'export-alexa', name: 'x' }),
    ).rejects.toThrow(/already/i)
    expect(created).toEqual([])
  })

  it('asks for the kind when the addon has several export kinds', async () => {
    const { provider } = fakeProvider({
      kinds: [
        { id: 'a', functionCap: 'device-export' },
        { id: 'b', functionCap: 'device-export' },
      ],
    })
    await expect(
      createExportInstance(depsOf(provider), { addonId: 'export-alexa', name: 'x' }),
    ).rejects.toThrow(/kind/i)
  })
})

describe('previewExportInstance', () => {
  it('answers exactly what the create would do and refuses what it would refuse', async () => {
    const { provider } = fakeProvider({ existing: [{ id: 'a', name: 'A', kind: 'homes' }] })
    const preview = await previewExportInstance(depsOf(provider), {
      addonId: 'export-alexa',
      name: 'Kitchen',
    })
    expect(preview).toMatchObject({ kind: 'homes', kindLabel: 'Label homes', name: 'Kitchen' })
    expect(preview.existing).toEqual([{ id: 'a', name: 'A' }])
    const secretForm = fakeProvider({ form: formWith({ type: 'password', key: 't', label: 'T' }) })
    await expect(
      previewExportInstance(depsOf(secretForm.provider), {
        addonId: 'export-alexa',
        name: 'x',
        values: { t: 'v' },
      }),
    ).rejects.toThrow(/secret/i)
  })
})
