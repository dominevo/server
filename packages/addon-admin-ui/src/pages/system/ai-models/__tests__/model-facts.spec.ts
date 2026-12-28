import { describe, expect, it } from 'vitest'
import { askedFor, has, modelsOf, obstacleOf, placeOf, standingOf } from '../model-facts'
import { ability, failedTest, modelOf, onlineVerdict, providerOf, rowOf, viewOf } from './fixtures'

const values = (over: Record<string, unknown>) =>
  new Map([['ai:oak', { providerId: 'house', model: 'oak-30', abilities: [ability('chat')], ...over }]])

describe('what is known of a model', () => {
  it('a permission that was not read is unknown, never off', () => {
    const [model] = modelsOf({
      rows: [rowOf('oak', 'Oak 30')],
      values: values({}),
      providers: undefined,
      catalog: undefined,
      policy: undefined,
    })
    expect(model?.features).toBeNull()
    expect(model?.online).toBeNull()
    expect(model !== undefined && standingOf(model, 'home-questions')).toBe('unknown')
    expect(model !== undefined && has(model, 'home-questions')).toBe(false)
  })

  it('an online account is paid, unless it keeps to its free quota', () => {
    const costWith = (quota: { freeOnly: boolean; windows: [] } | null) =>
      modelsOf({
        rows: [rowOf('oak', 'Oak 30')],
        values: values({}),
        providers: [providerOf('house', { online: true, quota })],
        catalog: undefined,
        policy: viewOf([]),
      })[0]?.cost
    expect(costWith(null)).toBe('paid')
    expect(costWith({ freeOnly: true, windows: [] })).toBe('free-only')
  })

  it('tells declared, failed, switched off and unknown abilities apart', () => {
    const standing = (state: ReturnType<typeof ability>) =>
      standingOf(modelOf('oak', { abilities: [state] }), 'pictures')
    expect(standing(ability('pictures', { origin: 'declared', on: false }))).toBe('untested')
    expect(standing(ability('pictures', { on: false, test: failedTest }))).toBe('failed')
    expect(standing(ability('pictures', { on: false }))).toBe('off')
    expect(standing(ability('chat'))).toBe('absent')
  })
})

describe('the place in Automatic', () => {
  const sees = [ability('chat'), ability('pictures')]
  const oak = modelOf('oak')
  const lynx = modelOf('lynx', { abilities: sees })
  const birch = modelOf('birch', { abilities: sees })
  const models = [oak, lynx, birch]

  it('photos follow the chat list, counting only who looks at them', () => {
    const chat = ['ai:oak', 'ai:lynx']
    expect(askedFor('pictures', chat, models)).toEqual([lynx])
    expect(placeOf(lynx, 'pictures', chat, models)).toEqual({ kind: 'at', position: 1 })
    expect(placeOf(lynx, 'chat', chat, models)).toEqual({ kind: 'at', position: 2 })
    expect(placeOf(birch, 'pictures', chat, models)).toEqual({ kind: 'out' })
  })

  it('says why an ability that is not on has no place', () => {
    const waiting = modelOf('new', { abilities: [ability('chat', { origin: 'declared' })] })
    expect(placeOf(waiting, 'chat', ['ai:new'], [waiting])).toEqual({ kind: 'untested' })
  })
})

describe('what keeps a model out of the list', () => {
  it('names an online address the hub cannot tell', () => {
    const verdict = onlineVerdict('sky', { destination: null })
    expect(obstacleOf(modelOf('sky', { verdict }))).toBe('address-unknown')
  })
  it('an online model that only waits for the yes has no obstacle', () => {
    expect(obstacleOf(modelOf('sky', { verdict: onlineVerdict('sky') }))).toBeNull()
  })
})
