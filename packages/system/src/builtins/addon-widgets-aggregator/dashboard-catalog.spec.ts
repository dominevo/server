/** What anybody signed in reads of the addons and their widgets, through the real addon (planning#1695). */
import {
  type AddonContext,
  DashboardCatalogSchema,
  EventCategory,
  type IAddonWidgetsAggregatorProvider,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeAddonContext,
  registrationsOf,
} from '../device-manager/__tests__/typed-addon-context.js'
import { resolveAddonDistDir } from '../../kernel/addon-package-dir.js'
import { AddonWidgetsAggregatorAddon } from './addon-widgets-aggregator.addon.js'

vi.mock('../../kernel/addon-package-dir.js', async (original) => {
  const real = await original<typeof import('../../kernel/addon-package-dir.js')>()
  return { ...real, resolveAddonDistDir: vi.fn(real.resolveAddonDistDir) }
})

const FULL_WIDGET = {
  tab: 'dashboard',
  subTab: 'sub',
  label: 'Clock',
  labelKey: 'demo:clock',
  order: 3,
  kind: 'remote',
  remote: {
    remoteName: 'demo_widgets',
    exposedModule: './widgets',
    componentKey: 'clock',
    extra: 'LEAK',
  },
  stableId: 'clock',
  description: 'The time',
  descriptionKey: 'demo:clock.about',
  icon: 'clock',
  bundle: 'remoteEntry.js',
  hosts: ['dashboard', 'device-tab'],
  requires: {
    deviceContext: true,
    integrationContext: false,
    hostApi: 2,
    deviceTypes: ['camera'],
    extra: 'LEAK',
  },
  configSchema: {
    sections: [
      { id: 's', title: 'S', fields: [{ type: 'text', key: 'a', label: 'A', value: 'LEAK' }] },
    ],
  },
  preAuth: false,
  defaultSize: 'sm',
  allowedSizes: ['sm', 'md'],
  defaultColumns: 4,
  defaultRows: 2,
  fieldOfTomorrow: 'LEAK',
} as const

const row = (id: string, over: object = {}, state?: string) => ({
  manifest: {
    id,
    name: `The ${id}`,
    nameKey: `${id}:name`,
    version: '9.9.9',
    packageName: `@demo/${id}`,
    packageVersion: '9.9.9',
    capabilities: [{ name: 'addon-widgets-source' }],
    path: '/data/addons/LEAK',
    ...over,
  },
  source: 'installed',
  installSource: 'npm',
  health: { lastError: { message: 'LEAK' } },
  ...(state !== undefined && {
    process: { pid: 42, mode: 'forked', state, reason: 'LEAK' },
  }),
})

function isWidgetsProvider(value: unknown): value is IAddonWidgetsAggregatorProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'getDashboardCatalog') === 'function'
  )
}

async function boot(
  sources: Readonly<Record<string, readonly unknown[]>>,
  list: () => Promise<unknown> = async () => [row('demo', {}, 'running')],
) {
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const readSource = vi.fn(async (id: string) => sources[id] ?? [])
  const onReady = new Set<() => void>()
  const eventBus: IEventBus = {
    emit: () => undefined,
    subscribe: (filter: { category?: unknown }, handler: (event: never) => void) => {
      if (filter.category !== EventCategory.AddonWidgetReady) return () => undefined
      const call = () => Reflect.apply(handler, undefined, [])
      onReady.add(call)
      return () => onReady.delete(call)
    },
    getRecent: () => [],
  }
  const base = makeAddonContext({
    eventBus,
    id: 'addon-widgets-aggregator',
    logger,
    settings: {
      readAddonStore: async () => ({}),
      writeAddonStore: async () => undefined,
      readDeviceStoreBatch: async () => new Map(),
      listDeviceStoreIds: async () => [],
      readDeviceStore: async () => ({}),
      writeDeviceStore: async () => undefined,
      clearDeviceStore: async () => undefined,
      readDeviceRuntimeState: async () => ({}),
      writeDeviceRuntimeState: async () => undefined,
      clearDeviceRuntimeState: async () => undefined,
      getSection: async () => ({}),
      setSection: async () => undefined,
    },
    api: { addons: { list: { query: list } } },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: {
      getCollection: () => [],
      getCollectionEntries: () =>
        Object.keys(sources).map((id) => [id, { listWidgets: () => readSource(id) }]),
    },
  })
  const provider = registrationsOf(await new AddonWidgetsAggregatorAddon().initialize(ctx))
    .map((one) => one.provider)
    .find(isWidgetsProvider)
  if (provider === undefined) throw new Error('addon-widgets provider not registered')
  const widgetReady = () => {
    for (const call of onReady) call()
  }
  return { provider, warn, readSource, widgetReady }
}

describe('the widget catalogue of a dashboard', () => {
  it('answers with these fields and no other, whatever the addon and the roster carry', async () => {
    const { provider } = await boot({ demo: [FULL_WIDGET] })
    const answer = await provider.getDashboardCatalog()
    // Exact on purpose: a field that is not here has not been decided on for everybody.
    expect(answer).toStrictEqual({
      widgets: [
        {
          widgetId: 'demo/clock',
          addonId: 'demo',
          stableId: 'clock',
          label: 'Clock',
          labelKey: 'demo:clock',
          description: 'The time',
          descriptionKey: 'demo:clock.about',
          icon: 'clock',
          order: 3,
          hosts: ['dashboard', 'device-tab'],
          requires: { deviceContext: true, hostApi: 2, deviceTypes: ['camera'] },
          defaultSize: 'sm',
          allowedSizes: ['sm', 'md'],
          defaultRows: 2,
          configSchema: {
            sections: [{ id: 's', title: 'S', fields: [{ type: 'text', key: 'a', label: 'A' }] }],
          },
          bundleUrl: expect.stringMatching(
            /^\/api\/addon-widgets\/demo\/v[0-9a-f]+\/remoteEntry\.js$/,
          ),
          remote: {
            remoteName: 'demo_widgets',
            exposedModule: './widgets',
            componentKey: 'clock',
          },
        },
      ],
      addons: [{ id: 'demo', name: 'The demo', nameKey: 'demo:name', state: 'running' }],
    })
    expect(DashboardCatalogSchema.safeParse(answer).success).toBe(true)
  })

  it('lists a widget once when its addon runs on several nodes, as the hub declares it', async () => {
    const { provider } = await boot({
      'demo@node-a': [{ ...FULL_WIDGET, label: 'Older clock' }],
      demo: [FULL_WIDGET],
      'demo@node-b': [FULL_WIDGET, { ...FULL_WIDGET, stableId: 'only-there' }],
      other: [FULL_WIDGET],
    })
    const listed = await provider.listWidgets()
    expect(listed.map((w) => `${w.addonId}/${w.stableId}: ${w.label}`).toSorted()).toEqual([
      'demo/clock: Clock',
      'demo/only-there: Clock',
      'other/clock: Clock',
    ])
    expect((await provider.getDashboardCatalog()).widgets).toHaveLength(3)
  })

  it('has only widgets a dashboard may place', async () => {
    const other = (stableId: string, over: object) => ({ ...FULL_WIDGET, stableId, ...over })
    const { provider } = await boot({
      demo: [
        FULL_WIDGET,
        other('tab', { hosts: ['device-tab'] }),
        other('integration', { requires: { deviceContext: false, integrationContext: true } }),
        other('sign-in', { preAuth: true }),
      ],
    })
    const { widgets } = await provider.getDashboardCatalog()
    expect(widgets.map(({ widgetId }) => widgetId)).toEqual(['demo/clock'])
  })

  it('has a widget once when its addon runs on two nodes, with the defaults of what it left out', async () => {
    const { defaultSize: _size, allowedSizes: _sizes, defaultRows: _rows, ...bare } = FULL_WIDGET
    const { provider } = await boot({ demo: [bare], 'demo@agent-a': [bare] })
    const { widgets } = await provider.getDashboardCatalog()
    expect(widgets).toHaveLength(1)
    expect(widgets[0]).toMatchObject({
      widgetId: 'demo/clock',
      defaultSize: 'md',
      allowedSizes: ['sm', 'md', 'lg'],
      defaultRows: 1,
    })
  })

  it('names the addons that bring widgets, with a state and never a reason', async () => {
    const states = ['starting', 'running', 'failed', 'refused', 'missing', 'unknown'] as const
    const { provider } = await boot({}, async () => [
      ...states.map((state) => row(state, {}, state)),
      row('silent', {
        name: undefined,
        nameKey: undefined,
        capabilities: ['addon-widgets-source'],
      }),
      row('plain', { capabilities: ['device-provider'] }, 'running'),
      row('bare', { capabilities: undefined }, 'running'),
    ])
    const { addons } = await provider.getDashboardCatalog()
    expect(addons.map(({ id, state }) => [id, state])).toEqual([
      ['starting', 'starting'],
      ['running', 'running'],
      ['failed', 'stopped'],
      ['refused', 'stopped'],
      ['missing', 'stopped'],
      ['unknown', 'unknown'],
      ['silent', 'unknown'],
    ])
    expect(addons.at(-1)).toStrictEqual({ id: 'silent', name: 'silent', state: 'unknown' })
  })

  it('fails when the addons cannot be read, and tells only the log why', async () => {
    const { provider, warn } = await boot({ demo: [FULL_WIDGET] }, async () => {
      throw new Error('ENOENT /data/addons')
    })
    await expect(provider.getDashboardCatalog()).rejects.toThrow(
      /^the list of addons could not be read$/,
    )
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('roster'), {
      meta: { error: expect.stringContaining('ENOENT') },
    })
  })
})

describe('the widget catalogue, asked more than once', () => {
  afterEach(() => vi.useRealTimers())

  const roster = () => vi.fn(async (): Promise<unknown> => [row('demo', {}, 'running')])
  const both = { demo: [FULL_WIDGET], 'demo@agent-a': [FULL_WIDGET] }

  it('is read once for the callers that ask together, and for those that ask soon after', async () => {
    const list = roster()
    const { provider, readSource } = await boot(both, list)
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => provider.getDashboardCatalog()),
    )
    expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1)
    await provider.getDashboardCatalog()
    expect(list).toHaveBeenCalledTimes(1)
    expect(readSource.mock.calls).toEqual([['demo'], ['demo@agent-a']])
  })

  it('is read again after a few seconds, with the addons of that moment', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000 })
    const list = roster()
    const { provider } = await boot(both, list)
    await provider.getDashboardCatalog()
    list.mockResolvedValue([])
    vi.setSystemTime(5_999)
    expect((await provider.getDashboardCatalog()).addons).toHaveLength(1)
    vi.setSystemTime(6_000)
    expect((await provider.getDashboardCatalog()).addons).toEqual([])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('is read again by the next call when it failed', async () => {
    const list = roster().mockRejectedValueOnce(new Error('not yet'))
    const { provider } = await boot(both, list)
    const together = await Promise.allSettled([
      provider.getDashboardCatalog(),
      provider.getDashboardCatalog(),
    ])
    expect(together.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    expect(list).toHaveBeenCalledTimes(1)
    expect((await provider.getDashboardCatalog()).addons).toHaveLength(1)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('is read again when an addon says that its widgets are ready, also during a read', async () => {
    const list = roster()
    const { provider, widgetReady } = await boot(both, list)
    const before = provider.getDashboardCatalog()
    widgetReady()
    list.mockResolvedValue([])
    const after = provider.getDashboardCatalog()
    expect((await before).addons).toHaveLength(1)
    expect((await after).addons).toEqual([])
    expect((await provider.getDashboardCatalog()).addons).toEqual([])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('finds the directory of an addon once for all its widgets', async () => {
    const more = ['a', 'b', 'c'].map((stableId) => ({ ...FULL_WIDGET, stableId }))
    const { provider } = await boot({ demo: more })
    vi.mocked(resolveAddonDistDir).mockClear()
    expect((await provider.getDashboardCatalog()).widgets).toHaveLength(3)
    expect(resolveAddonDistDir).toHaveBeenCalledTimes(1)
  })
})
