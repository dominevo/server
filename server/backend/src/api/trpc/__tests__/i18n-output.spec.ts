/**
 * D863 output points: the error formatter (coded error -> translated `message`,
 * code kept in `data.i18n`) and the schema-localizing middleware (`labelKey` ->
 * catalog text in the request language, English otherwise).
 */
import { getCatalogRegistry, resetCatalogRegistryForTests } from '@dominevo/server/system'
import { type AppInfo, addonWidgetsCapability, appsCapability, userError } from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveRequestLang } from '../../../i18n/request-lang.js'
import { formatTrpcError } from '../cap-route-error-formatter.js'
import { createCallerFactory, protectedProcedure, trpcRouter } from '../trpc.middleware.js'
import type { TrpcContext } from '../trpc.context.js'
import { trpcUserError } from '../user-error.js'

function shapeFor(message: string): Parameters<typeof formatTrpcError>[0]['shape'] {
  return { message, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } }
}

describe('error formatter', () => {
  it('translates a coded error to Italian and keeps the code and params in the payload', () => {
    const error = trpcUserError('NOT_FOUND', 'device.not-found', { id: 7 }, 'Device 7 not found')
    const out = formatTrpcError({ error, shape: shapeFor(error.message), ctx: { lang: 'it' } })
    expect(out.message).toBe('Dispositivo 7 non trovato')
    expect(out.data.i18n).toEqual({ code: 'device.not-found', params: { id: 7 } })
  })

  it('keeps the English message in English, with the code still in the payload', () => {
    const error = trpcUserError('NOT_FOUND', 'device.not-found', { id: 7 }, 'Device 7 not found')
    const out = formatTrpcError({ error, shape: shapeFor(error.message), ctx: { lang: 'en' } })
    expect(out.message).toBe('Device 7 not found')
    expect(out.data.i18n?.code).toBe('device.not-found')
  })

  it('leaves an unknown code with its original English message', () => {
    const error = trpcUserError('BAD_REQUEST', 'made.up-code', undefined, 'Something odd')
    const out = formatTrpcError({ error, shape: shapeFor(error.message), ctx: { lang: 'it' } })
    expect(out.message).toBe('Something odd')
  })

  it('passes a legacy error (no code) through unchanged, as a string message', () => {
    const error = new TRPCError({ code: 'BAD_REQUEST', message: 'Plain old failure' })
    const out = formatTrpcError({ error, shape: shapeFor(error.message), ctx: { lang: 'it' } })
    expect(out.message).toBe('Plain old failure')
    expect(typeof out.message).toBe('string')
    expect(out.data).not.toHaveProperty('i18n')
  })

  it('finds a code on a plain Error thrown from a handler (cause chain)', () => {
    const error = new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Invalid credentials',
      cause: userError('auth.invalid-credentials', undefined, 'Invalid credentials'),
    })
    const out = formatTrpcError({ error, shape: shapeFor(error.message), ctx: { lang: 'it' } })
    expect(out.message).toBe('Credenziali non valide')
  })

  it('answers English when the context carries no language (mesh)', () => {
    const error = trpcUserError('FORBIDDEN', 'auth.admin-required', undefined, 'Admin required')
    expect(formatTrpcError({ error, shape: shapeFor('Admin required') }).message).toBe(
      'Admin required',
    )
  })
})

describe('schema localization middleware', () => {
  beforeEach(() => {
    resetCatalogRegistryForTests()
    getCatalogRegistry().set(
      'demo',
      'it',
      {
        'host.label': 'Server',
        'sec.title': 'Connessione',
        'manifest.demo-addon.name': 'Dimostrazione',
        'manifest.demo-addon.description': 'Un addon di prova',
      },
      'spec',
    )
  })
  afterEach(() => resetCatalogRegistryForTests())

  const schema = {
    sections: [
      {
        id: 'sec',
        title: 'Connection',
        titleKey: 'demo:sec.title',
        fields: [
          { key: 'host', label: 'Host', labelKey: 'demo:host.label' },
          { key: 'port', label: 'Port', labelKey: 'demo:port.label' },
        ],
      },
    ],
  }
  const router = trpcRouter({
    integrationInstances: trpcRouter({
      instanceFormSchema: protectedProcedure.query(() => schema),
    }),
    addonSettings: trpcRouter({
      getScopedSettings: protectedProcedure.query(() => schema),
    }),
    terminalSession: trpcRouter({
      listProfiles: protectedProcedure.query(() => [{ id: 'p', settingsSchema: schema }]),
    }),
    streamParams: trpcRouter({ getConfigSchema: protectedProcedure.query(() => schema) }),
    pipelineExecutor: trpcRouter({
      getOrchestratorConfigSchema: protectedProcedure.query(() => schema),
      getDetectionConfigSchema: protectedProcedure.query(() => schema),
    }),
    addons: trpcRouter({
      list: protectedProcedure.query(() => [
        {
          manifest: {
            id: 'demo-addon',
            name: 'Demo',
            nameKey: 'demo:manifest.demo-addon.name',
            description: 'A demo addon',
            descriptionKey: 'demo:manifest.demo-addon.description',
          },
        },
      ]),
    }),
    other: trpcRouter({ getThing: protectedProcedure.query(() => schema) }),
  })
  const caller = createCallerFactory(router)
  const ctxFor = (lang?: 'en' | 'it'): TrpcContext => ({
    user: {
      id: 'u',
      username: 'u',
      isAdmin: true,
      isApiKey: false,
      permissions: { isAdmin: true, allowedProviders: '*', allowedDevices: {} },
      scopes: ['*'],
    },
    ...(lang !== undefined ? { lang } : {}),
  })

  it('serves the Italian text for it, English for en, and English for an unknown key', async () => {
    const italian = await caller(ctxFor('it')).integrationInstances.instanceFormSchema()
    expect(italian.sections[0]?.title).toBe('Connessione')
    expect(italian.sections[0]?.fields[0]?.label).toBe('Server')
    expect(italian.sections[0]?.fields[1]?.label).toBe('Port')

    const en = await caller(ctxFor('en')).integrationInstances.instanceFormSchema()
    expect(en).toEqual(schema)
    const none = await caller(ctxFor()).integrationInstances.instanceFormSchema()
    expect(none).toEqual(schema)
  })

  it('localizes the scoped settings form the same way', async () => {
    const italian = await caller(ctxFor('it')).addonSettings.getScopedSettings()
    expect(italian.sections[0]?.title).toBe('Connessione')
  })

  it('localizes a schema nested inside a list answer (terminal profiles) and the other schema-serving caps', async () => {
    const profiles = await caller(ctxFor('it')).terminalSession.listProfiles()
    expect(profiles[0]?.settingsSchema.sections[0]?.title).toBe('Connessione')
    const stream = await caller(ctxFor('it')).streamParams.getConfigSchema()
    expect(stream.sections[0]?.title).toBe('Connessione')
    const orchestrator = await caller(ctxFor('it')).pipelineExecutor.getOrchestratorConfigSchema()
    expect(orchestrator.sections[0]?.title).toBe('Connessione')
    const detection = await caller(ctxFor('it')).pipelineExecutor.getDetectionConfigSchema()
    expect(detection.sections[0]?.title).toBe('Connessione')
  })

  it('localizes the addon roster: name and description follow the request language', async () => {
    const italian = await caller(ctxFor('it')).addons.list()
    expect(italian[0]?.manifest.name).toBe('Dimostrazione')
    expect(italian[0]?.manifest.description).toBe('Un addon di prova')
    const en = await caller(ctxFor('en')).addons.list()
    expect(en[0]?.manifest.name).toBe('Demo')
  })

  it('only touches the methods that serve a schema', async () => {
    const other = await caller(ctxFor('it')).other.getThing()
    expect(other).toEqual(schema)
  })
})

describe('the widgets of addons', () => {
  beforeEach(() => {
    resetCatalogRegistryForTests()
    getCatalogRegistry().set(
      'demo',
      'it',
      { 'widget.clock.label': 'Orologio', 'widget.clock.seconds': 'Secondi' },
      'spec',
    )
  })
  afterEach(() => resetCatalogRegistryForTests())

  const clock = {
    tab: 'dashboard',
    label: 'Clock',
    labelKey: 'demo:widget.clock.label',
    description: 'What time it is',
    descriptionKey: 'demo:widget.clock.description',
    kind: 'remote' as const,
    remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: 'clock' },
    stableId: 'clock',
    bundle: 'remoteEntry.js',
    hosts: ['dashboard' as const],
    requires: {},
    configSchema: {
      sections: [
        {
          id: 'look',
          title: 'Look',
          fields: [
            {
              type: 'boolean' as const,
              key: 'seconds',
              label: 'Seconds',
              labelKey: 'demo:widget.clock.seconds',
            },
          ],
        },
      ],
    },
    addonId: 'demo',
    bundleUrl: '/api/addon-widgets/demo/remoteEntry.js',
  }
  const { labelKey: _labelKey, descriptionKey: _descriptionKey, ...unkeyed } = clock
  // Through the cap's own output schema: a key it does not know would be dropped here.
  const router = trpcRouter({
    addonWidgets: trpcRouter({
      listWidgets: protectedProcedure
        .output(addonWidgetsCapability.methods.listWidgets.output)
        .query(() => [clock, { ...unkeyed, stableId: 'unkeyed' }]),
    }),
  })
  const read = (lang?: 'en' | 'it') =>
    createCallerFactory(router)({
      user: {
        id: 'u',
        username: 'u',
        isAdmin: false,
        isApiKey: false,
        permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
        scopes: ['*'],
      },
      ...(lang !== undefined ? { lang } : {}),
    }).addonWidgets.listWidgets()

  it('are named in the language of the request, their settings included', async () => {
    const [widget] = await read('it')
    expect(widget?.label).toBe('Orologio')
    expect(widget?.configSchema?.sections[0]?.fields[0]).toMatchObject({ label: 'Secondi' })
  })

  it('keep the English of a text the catalog does not have', async () => {
    const [widget] = await read('it')
    expect(widget?.description).toBe('What time it is')
  })

  it('keep the English when they name no key at all', async () => {
    const [, widget] = await read('it')
    expect(widget?.label).toBe('Clock')
  })

  it.each(['en', undefined] as const)('are in English for a request in %s', async (lang) => {
    const [widget] = await read(lang)
    expect(widget?.label).toBe('Clock')
  })

  it('are in English when the addon ships no such language', async () => {
    resetCatalogRegistryForTests()
    const [widget] = await read('it')
    expect(widget?.label).toBe('Clock')
  })
})

describe('the widget catalogue of a dashboard', () => {
  beforeEach(() => {
    resetCatalogRegistryForTests()
    const italian = { 'widget.clock.label': 'Orologio', 'manifest.demo.name': 'Dimostrazione' }
    getCatalogRegistry().set('demo', 'it', italian, 'spec')
  })
  afterEach(() => resetCatalogRegistryForTests())

  const answer = {
    widgets: [
      {
        widgetId: 'demo/clock',
        addonId: 'demo',
        stableId: 'clock',
        label: 'Clock',
        labelKey: 'demo:widget.clock.label',
        hosts: ['dashboard' as const],
        requires: {},
        bundleUrl: '/api/addon-widgets/demo/remoteEntry.js',
        remote: { remoteName: 'demo_widgets', exposedModule: './widgets' },
      },
    ],
    addons: [
      { id: 'demo', name: 'Demo', nameKey: 'demo:manifest.demo.name', state: 'running' as const },
    ],
  }
  const router = trpcRouter({
    addonWidgets: trpcRouter({
      getDashboardCatalog: protectedProcedure
        .output(addonWidgetsCapability.methods.getDashboardCatalog.output)
        .query(() => answer),
    }),
  })

  it('names widgets and addons in the language the app is drawn in', async () => {
    const read = await createCallerFactory(router)({
      user: {
        id: 'u',
        username: 'u',
        isAdmin: false,
        isApiKey: false,
        permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
        scopes: ['*'],
      },
      lang: 'en',
      askedLang: 'it',
    }).addonWidgets.getDashboardCatalog()
    expect(read.widgets[0]?.label).toBe('Orologio')
    expect(read.addons[0]?.name).toBe('Dimostrazione')
  })
})

describe('the apps the shell offers', () => {
  beforeEach(() => resetCatalogRegistryForTests())
  afterEach(() => resetCatalogRegistryForTests())

  /** One list for everybody, as a provider that keeps it would answer. */
  const kept: readonly AppInfo[] = [
    {
      addonId: 'demo-addon',
      app: {
        id: 'demo',
        label: { key: 'server:apps.intercom', fallback: 'Intercom' },
        icon: { kind: 'glyph', name: 'phone' },
        entry: { kind: 'native', route: '/demo' },
        reach: { kind: 'hub' },
        adminOnly: false,
        nav: [
          {
            id: 'group',
            label: { key: 'demo:nav.group', fallback: 'Group' },
            items: [
              {
                id: 'one',
                label: { key: 'demo:nav.one', fallback: 'One' },
                icon: 'phone',
                path: '/one',
              },
            ],
          },
          { id: 'plain', label: null, items: [] },
        ],
        takesSharedSearch: false,
        settings: { label: { key: 'demo:gone', fallback: 'Settings' }, path: '/settings' },
      },
    },
  ]
  const router = trpcRouter({
    apps: trpcRouter({
      listApps: protectedProcedure.output(appsCapability.methods.listApps.output).query(() => kept),
    }),
  })
  const texts = async (language?: string) => {
    const [info] = await createCallerFactory(router)({
      user: {
        id: 'u',
        username: 'u',
        isAdmin: false,
        isApiKey: false,
        permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
        scopes: ['*'],
      },
      // As the header of a request reads: a language the hub does not have is English.
      lang: resolveRequestLang(language === undefined ? {} : { explicitLang: language }),
    }).apps.listApps()
    const app = info?.app
    const [group, plain] = app?.nav ?? []
    return [
      app?.label.fallback,
      group?.label?.fallback,
      group?.items[0]?.label.fallback,
      plain?.label,
      app?.settings?.label?.fallback,
    ]
  }
  const ENGLISH = ['Intercom', 'Group', 'One', null, 'Settings']
  const demo = (): boolean =>
    getCatalogRegistry().set('demo', 'it', { 'nav.group': 'Gruppo', 'nav.one': 'Uno' }, 'spec')

  it('are named in the language of each caller, one after the other', async () => {
    demo()
    const italian = ['Interfono', 'Gruppo', 'Uno', null, 'Settings']
    expect(await texts('it')).toEqual(italian)
    expect(await texts('en')).toEqual(ENGLISH)
    expect(await texts('it')).toEqual(italian)
    expect(await texts()).toEqual(ENGLISH)
    expect(kept[0]?.app.label.fallback).toBe('Intercom')
  })

  it('are named the same among the permissions, where a feature has a key of the page', async () => {
    const entries = [
      { id: 'app:demo', label: { key: 'server:apps.intercom', fallback: 'Intercom' } },
      { id: 'demo.see', label: { key: 'feature.demo.see', fallback: 'See' } },
    ]
    const catalog = createCallerFactory(
      trpcRouter({
        permissions: trpcRouter({ getCatalog: protectedProcedure.query(() => ({ entries })) }),
      }),
    )
    const user = {
      id: 'u',
      username: 'u',
      isAdmin: true,
      isApiKey: false,
      permissions: { isAdmin: true, allowedProviders: '*' as const, allowedDevices: {} },
      scopes: ['*' as const],
    }
    const answer = await catalog({ user, lang: 'it' }).permissions.getCatalog()
    expect(answer.entries.map(({ label }) => label.fallback)).toEqual(['Interfono', 'See'])
  })

  it('are in English for a language the hub does not have', async () => {
    demo()
    expect(await texts('xx')).toEqual(ENGLISH)
  })

  it('take the texts of an addon as soon as its catalog is there', async () => {
    expect(await texts('it')).toEqual(['Interfono', 'Group', 'One', null, 'Settings'])
    demo()
    expect((await texts('it'))[1]).toBe('Gruppo')
  })
})
