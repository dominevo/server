/**
 * The mark "may use what it is sent" (planning#1665): an administrator's word about a provider
 * account. From the save, over what is stored, to what a person is shown and asked.
 */
import { describe, expect, it } from 'vitest'
import { DefaultsStore } from '../defaults-store.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { aiRecordKinds } from '../record-kinds.js'
import { accountsOver } from './support/accounts.js'
import { makeAiRecords } from './support/fake-records.js'
import { makeProfile } from './support/profile.js'
import { profileDraftOf, putProfile } from './support/put-profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

async function setup() {
  const world = await makeAiRecords()
  const store = ProfileStore.of(world.records)
  const accounts = accountsOver(world.records, store.providers)
  const { provider } = buildLlmProvider({
    accounts,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(world.records),
    client: {
      supports: () => true,
      generate: async () => {
        throw new Error('nothing is generated here')
      },
      openStream: async () => ({ kind: 'unsupported' }),
    },
    usage: { record: async () => {}, rollup: async () => [] },
  })
  const row = async (id: string) =>
    (await world.records.kind(aiRecordKinds['llm-providers']).get(id))?.data
  return { provider, store, row, accounts, records: world.records }
}

const ONLINE = {
  addonId: 'ai',
  providerType: 'openai-compatible',
  name: 'Vendor',
  providerConfig: { baseUrl: 'https://api.example.com/v1' },
}
const HOME = { ...ONLINE, name: 'Box', providerConfig: { baseUrl: 'http://box.lan:1234/v1' } }

describe('saveProvider: may the provider use what it is sent', () => {
  it('is off until an administrator says so, and a save that does not name it keeps it', async () => {
    const { provider } = await setup()
    const { id, ...saved } = await provider.saveProvider(ONLINE)
    expect(saved).toMatchObject({ online: true, usesYourData: false })
    expect(await provider.saveProvider({ ...ONLINE, id, usesYourData: true })).toMatchObject({
      usesYourData: true,
    })
    await provider.saveProvider({ ...ONLINE, id, name: 'Renamed' })
    expect(await provider.listProviders({})).toMatchObject([
      { name: 'Renamed', online: true, usesYourData: true },
    ])
    expect(await provider.saveProvider({ ...ONLINE, id, usesYourData: false })).toMatchObject({
      usesYourData: false,
    })
  })

  it('cannot be said of a provider at home, and nothing is stored', async () => {
    const { provider } = await setup()
    await expect(provider.saveProvider({ ...HOME, usesYourData: true })).rejects.toThrow('at home')
    expect(await provider.listProviders({})).toEqual([])
    expect(await provider.saveProvider({ ...HOME, usesYourData: false })).toMatchObject({
      online: false,
      usesYourData: false,
    })
  })

  it('goes when the address moves into the house: it does not come back with another vendor', async () => {
    const { provider, row } = await setup()
    const { id } = await provider.saveProvider({ ...ONLINE, usesYourData: true })
    expect(await provider.saveProvider({ ...HOME, id })).toMatchObject({ usesYourData: false })
    expect(await row(id)).not.toHaveProperty('usesYourData')
    expect(await provider.saveProvider({ ...ONLINE, id })).toMatchObject({ usesYourData: false })
  })
})

describe('a server at home that forwards a model to a service online', () => {
  const QUOTA = { windows: [], freeOnly: true }
  async function forwarding() {
    const w = await setup()
    const { id } = await w.provider.saveProvider(HOME)
    const save = (model: string) => {
      const draft = profileDraftOf(makeProfile({ id: 'p', model }))
      return w.store.upsert({ ...draft, providerId: id })
    }
    await save('big:cloud')
    return { ...w, id, save }
  }

  it('is an account: it takes the mark and a quota, and shows them', async () => {
    const { provider, store, accounts, id } = await forwarding()
    expect(await provider.listProviders({})).toMatchObject([{ online: true, usesYourData: false }])
    const said = { usesYourData: true, quota: QUOTA }
    expect(await provider.saveProvider({ ...HOME, id, ...said })).toMatchObject({
      online: true,
      ...said,
    })
    expect(await provider.listProviders({})).toMatchObject([{ online: true, ...said }])
    const profile = await store.getById('p')
    if (profile === null) throw new Error('not stored')
    expect(await accounts.of(profile)).toMatchObject({ usesYourData: true, quotaMissing: true })
  })

  it.each([
    ['while they are hidden', 'small'],
    ['while they are shown', 'big:cloud'],
  ])('its terms do not follow it to an address online, %s: that is another account', async (_when, model) => {
    const { provider, id, save } = await forwarding()
    await provider.saveProvider({ ...HOME, id, usesYourData: true, quota: QUOTA })
    await save(model)
    expect(await provider.saveProvider({ ...ONLINE, id })).toMatchObject({
      online: true,
      usesYourData: false,
      quota: null,
    })
  })

  it('what is said in the save that moves it online is of the new account', async () => {
    const { provider, id } = await forwarding()
    await provider.saveProvider({ ...HOME, id, usesYourData: true })
    expect(await provider.saveProvider({ ...ONLINE, id, quota: QUOTA })).toMatchObject({
      usesYourData: true, // free quota only: taken to use it until an administrator says not
      quota: QUOTA,
    })
    expect(await provider.saveProvider({ ...ONLINE, id, usesYourData: false })).toMatchObject({
      usesYourData: false,
      quota: QUOTA,
    })
  })

  it('is at home again when no model of it is forwarded, and says nothing of an account', async () => {
    const { provider, id, save } = await forwarding()
    await provider.saveProvider({ ...HOME, id, usesYourData: true })
    await save('small')
    expect(await provider.listProviders({})).toMatchObject([
      { online: false, usesYourData: false, quota: null },
    ])
    await expect(provider.saveProvider({ ...HOME, id, quota: QUOTA })).rejects.toThrow('at home')
  })

  it.each([
    ['names none of them', {}],
    ['sends back what it was shown', { usesYourData: false, quota: null }],
    ['moves it to another machine', { providerConfig: { baseUrl: 'http://other.lan:1234/v1' } }],
  ])('its terms are there again with the next forwarded model, after a save that %s', async (_name, change) => {
    const { provider, id, save } = await forwarding()
    const said = { usesYourData: true, quota: QUOTA }
    await provider.saveProvider({ ...HOME, id, ...said })
    await save('small')
    expect(await provider.saveProvider({ ...HOME, id, ...change })).toMatchObject({
      online: false,
      usesYourData: false,
      quota: null,
    })
    await save('big:cloud')
    expect(await provider.listProviders({})).toMatchObject([{ online: true, ...said }])
  })
})

describe('the account behind a profile', () => {
  it('has the mark of its provider; a machine of the house has none', async () => {
    const { store, accounts } = await setup()
    const config = { baseUrl: 'https://api.example.com/v1' }
    const profile = makeProfile({ id: 'p', providerConfig: config })
    await putProfile(store, profile)
    const read = await store.getById('p')
    if (read === null) throw new Error('not stored')
    expect(await accounts.of(read)).toMatchObject({ usesYourData: false })
    const provider = await store.providers.getById(read.providerId ?? '')
    if (provider === null) throw new Error('no provider')
    const { lock: _lock, kind: _kind, hasKey: _hasKey, ...draft } = provider
    await store.providers.upsert({ ...draft, terms: { usesYourData: true, quota: null } })
    // A writer that knows nothing of the mark leaves it as it is.
    const { terms: _terms, ...without } = draft
    await store.providers.upsert(without)
    expect(await accounts.of(read)).toMatchObject({ usesYourData: true })
    const home = { ...read, providerConfig: { baseUrl: 'http://box.lan:1234/v1' } }
    expect(await accounts.of(home)).toMatchObject({ usesYourData: false })
  })

  it('that cannot be read is an error, never "no mark"', async () => {
    const { records } = await setup()
    const accounts = accountsOver(records, {
      termsOf: async () => {
        throw new Error('store is closed')
      },
    })
    const profile = makeProfile({ providerConfig: { baseUrl: 'https://api.example.com/v1' } })
    await expect(accounts.of({ ...profile, providerId: 'x' })).rejects.toThrow('closed')
  })
})
