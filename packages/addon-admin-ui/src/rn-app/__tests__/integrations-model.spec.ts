import { describe, expect, it } from 'vitest'
import {
  canTestInstance,
  catalogue,
  catalogueAction,
  countableDevices,
  createKind,
  detailStatus,
  devicesByIntegration,
  listStatus,
  matches,
  proposedName,
  providerNames,
  searchIntegrations,
} from '../integrations/integrations-model.js'
import {
  parseCreateResult,
  parseDescription,
  parseDevices,
  parseInstance,
  parseIntegrations,
  parseProviderTypes,
  parseTestResult,
} from '../integrations/integrations-schemas.js'
import {
  RAW_DESCRIPTION,
  RAW_DEVICES,
  RAW_INSTANCE,
  RAW_INTEGRATIONS,
  RAW_TYPES,
} from './integrations-fixtures.js'

function must<T>(value: T | null): T {
  if (value === null) throw new Error('the fixture did not parse')
  return value
}

const ROWS = must(parseIntegrations(RAW_INTEGRATIONS))
const TYPES = must(parseProviderTypes(RAW_TYPES))
const DEVICES = must(parseDevices(RAW_DEVICES))
const INSTANCE = must(parseInstance(RAW_INSTANCE))
const DESCRIPTION = must(parseDescription(RAW_DESCRIPTION))
const [garage, standalone, bridge] = ROWS

describe('the hub answers the Integrations section reads', () => {
  it('an integration keeps its switch, its addon process and whether the hub owns it', () => {
    expect(ROWS.map((r) => [r.id, r.enabled, r.processState, r.fixed])).toEqual([
      ['int_1', true, 'running', false],
      ['int_2', false, 'running', false],
      ['int_3', true, 'crashed', true],
    ])
  })
  it('a list in another shape is refused, never read as "no integrations"', () => {
    expect(parseIntegrations({})).toBeNull()
    expect(parseIntegrations([{ id: 'x', addonId: 'a', name: 'n' }])).toBeNull()
    expect(parseProviderTypes([{ addonId: 'a', name: 'n', mode: 'other' }])).toBeNull()
    expect(parseDevices([{ id: 'one' }])).toBeNull()
  })
  it('an instance keeps the provider words for its state, and its secret only as a view', () => {
    expect(INSTANCE).toMatchObject({
      state: 'error',
      stateLabel: 'Sign-in failed',
      stateDetail: 'The recorder refused the password',
      lastCheckedAt: 1_700_000_000_000,
    })
    expect(INSTANCE.formValues.password).toEqual({
      $secret: 'ref',
      v: 1,
      set: true,
    })
  })
  it('an instance with no status has no state, it is not "ok"', () => {
    expect(parseInstance({ ...RAW_INSTANCE, status: undefined })?.state).toBeNull()
  })
  it('a test that did not run is never read as a pass or as a refusal', () => {
    expect(
      parseTestResult({
        success: true,
        status: 'validated',
        detail: '3 cameras',
      }),
    ).toEqual({
      status: 'validated',
      message: '3 cameras',
    })
    expect(parseTestResult({ success: false, status: 'unsupported' })?.status).toBe('unsupported')
    expect(parseTestResult({ success: false, error: 'timeout' })).toEqual({
      status: 'inconclusive',
      message: 'timeout',
    })
    expect(parseTestResult('ok')).toBeNull()
  })
  it('a create answers its id, and the integration a redirected device went to', () => {
    expect(parseCreateResult({ id: 'int_9' })).toEqual({
      id: 'int_9',
      redirected: null,
    })
    expect(
      parseCreateResult({
        id: 'int_1',
        redirected: {
          integrationId: 'int_1',
          deviceId: 7,
          deviceName: 'Porch',
        },
      })?.redirected,
    ).toEqual({ integrationId: 'int_1', deviceName: 'Porch' })
    expect(parseCreateResult({})).toBeNull()
  })
})

describe('the status of an integration', () => {
  it('the list tells off, running, crashed and unknown apart', () => {
    expect(listStatus(must(garage ?? null))).toMatchObject({
      status: 'online',
      reason: 'running',
    })
    expect(listStatus(must(standalone ?? null))).toMatchObject({
      status: 'offline',
      reason: 'disabled',
    })
    expect(listStatus(must(bridge ?? null))).toMatchObject({
      status: 'failed',
      reason: 'addonCrashed',
    })
    expect(listStatus({ ...must(garage ?? null), processState: 'starting' }).status).toBe('unknown')
    expect(listStatus({ ...must(garage ?? null), processState: 'stopped' }).reason).toBe(
      'addonStopped',
    )
  })
  it('the detail names the provider error, in its words', () => {
    expect(detailStatus(must(garage ?? null), INSTANCE)).toEqual({
      status: 'failed',
      reason: 'instanceError',
      detail: 'The recorder refused the password',
    })
  })
  it('an instance missing its settings is not shown as running', () => {
    const verdict = detailStatus(must(garage ?? null), {
      ...INSTANCE,
      state: 'unknown',
      configured: false,
    })
    expect(verdict).toMatchObject({
      status: 'degraded',
      reason: 'notConfigured',
    })
  })
  it('a provider that is down is the reason, whatever its last instance record said', () => {
    expect(detailStatus(must(bridge ?? null), { ...INSTANCE, state: 'ok' }).reason).toBe(
      'addonCrashed',
    )
    expect(detailStatus(must(garage ?? null), null).reason).toBe('running')
  })
})

describe('the devices of an integration', () => {
  it('a recorder camera counts, a container entity does not', () => {
    expect(countableDevices(DEVICES).map((d) => d.id)).toEqual([1, 2, 3, 5, 6])
  })
  it('a device belongs to the integration it names, else to the first of its addon, else to none', () => {
    const owned = devicesByIntegration(ROWS, DEVICES)
    expect(owned.get('int_1')?.map((d) => d.id)).toEqual([1, 2, 5])
    expect(owned.get('int_2')).toBeUndefined()
    expect(owned.get('int_3')?.map((d) => d.id)).toEqual([3])
    expect([...owned.values()].flat().some((d) => d.id === 6)).toBe(false)
  })
})

describe('search', () => {
  const names = providerNames(TYPES)
  it('matches the instance name, the provider name and the addon id, ignoring case and accents', () => {
    expect(searchIntegrations(ROWS, names, 'eclair').map((r) => r.id)).toEqual(['int_3'])
    expect(searchIntegrations(ROWS, names, 'CAMERAS').map((r) => r.id)).toEqual(['int_1', 'int_2'])
    expect(searchIntegrations(ROWS, names, 'provider-hub').map((r) => r.id)).toEqual(['int_3'])
    expect(searchIntegrations(ROWS, names, '  ')).toHaveLength(3)
    expect(searchIntegrations(ROWS, names, 'zzz')).toEqual([])
    expect(matches('', 'anything')).toBe(true)
  })
})

describe('the catalogue', () => {
  it('lists every provider, each with what picking it does', () => {
    expect(catalogue(TYPES, '').map((e) => [e.type.addonId, e.action])).toEqual([
      ['provider-hub', 'open'],
      ['provider-cam', 'form'],
      ['provider-cloud', 'web'],
      ['provider-rtsp', 'create'],
    ])
  })
  it('a provider that cannot add and has no instance to open is not offered a dead press', () => {
    const [cam] = TYPES
    expect(catalogueAction({ ...must(cam ?? null), canAdd: false })).toBe('web')
  })
  it('a new integration is named after the product, numbered when the name is taken', () => {
    const [cam] = TYPES
    const type = must(cam ?? null)
    expect(proposedName(type, [])).toBe('Cameras')
    expect(proposedName(type, ['Cameras', 'Cameras 2'])).toBe('Cameras 3')
    expect(proposedName({ ...type, providerLabel: 'Acme' }, [])).toBe('Acme')
  })
  it('a create names a kind only when the provider has several, and none when it cannot tell', () => {
    expect(createKind(DESCRIPTION)).toEqual({ kind: undefined })
    const fabric = { id: 'fabric', functionCap: 'broker', canTest: null }
    const bringer = {
      id: 'bridge',
      functionCap: 'device-provider',
      canTest: false,
    }
    expect(createKind({ canTest: true, kinds: [fabric, bringer] })).toEqual({
      kind: 'bridge',
    })
    expect(
      createKind({
        canTest: true,
        kinds: [fabric, { ...fabric, id: 'other' }],
      }),
    ).toBeNull()
  })
  it('a kind that says it has no test overrides its provider', () => {
    expect(canTestInstance(DESCRIPTION, 'recorder')).toBe(true)
    expect(
      canTestInstance(
        {
          canTest: true,
          kinds: [{ id: 'k', functionCap: 'device-provider', canTest: false }],
        },
        'k',
      ),
    ).toBe(false)
  })
})
