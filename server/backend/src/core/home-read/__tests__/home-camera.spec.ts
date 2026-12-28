/**
 * `home_camera` (planning#1691): which cameras are meant, and what is said of the picture of each.
 *
 * Disarm checks: a camera the hub refuses kept in the answer; a sleeping camera asked again until it
 * wakes; a picture of an hour ago answered as one of now; the ones over the limit not counted; a word
 * for all of them read as the name of one; a name nobody has answered as a count of zero.
 */
import {
  DeviceType,
  HOME_READ_MAX_PICTURES,
  type HomeAnswer,
  HomeAnswerSchema,
  HomeCameraInputSchema,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { withoutBlanks } from '../../../api/core/blank-arguments.js'
import { createHomeReadProvider } from '../home-read.provider.js'
import type { HomeDevice, HomeReads } from '../ports.js'
import { at, device, madeUpHome, NOW, pictureOf } from './made-up-home.js'

function ask(over: Partial<HomeReads> = {}) {
  const waited: number[] = []
  const home = madeUpHome(over)
  const provider = createHomeReadProvider(
    home,
    () => NOW,
    async (ms) => {
      waited.push(ms)
    },
  )
  return {
    provider,
    waited,
    pictures: () => home.asked.filter(({ read }) => read === 'picture').map(({ input }) => input),
  }
}
const cameras = (answer: HomeAnswer) =>
  answer.block?.type === 'pictures' ? answer.block.cameras : []
const names = (answer: HomeAnswer) => cameras(answer).map(({ name }) => name)

const fleet = (...devices: readonly HomeDevice[]): Partial<HomeReads> => ({
  devices: async () => devices,
})
const cam = (id: number, name: string, over: Partial<HomeDevice> = {}) =>
  device(id, name, DeviceType.Camera, null, over)

describe('which camera is meant', () => {
  it('finds it by its name, with when the picture was taken', async () => {
    const answer = await ask().provider.camera({ camera: 'garage' })
    expect(HomeAnswerSchema.parse(answer)).toEqual(answer)
    expect(answer).toMatchObject({ about: { place: 'Camera garage', count: 1 }, more: 0 })
    expect(cameras(answer)).toEqual([
      {
        deviceId: 9,
        name: 'Camera garage',
        room: 'Garage',
        picture: 'now',
        takenAt: '14:30',
        why: null,
      },
    ])
  })

  it('finds the ones of a room that no camera has in its name', async () => {
    const inRoom = { areaId: 'a-living' }
    const { provider } = ask(
      fleet(cam(1, 'Uno', inRoom), cam(2, 'Due', inRoom), cam(3, 'Tre', { areaId: 'a-garden' })),
    )
    expect(names(await provider.camera({ camera: 'soggiorno' }))).toEqual(['Uno', 'Due'])
  })

  it('a room or a camera of exactly that name comes before the word for all of them', async () => {
    const home: Partial<HomeReads> = {
      areas: async () => [{ id: 'a-bed', name: 'Camera' }],
      devices: async () => [cam(1, 'Letto', { areaId: 'a-bed' }), cam(2, 'Telecamera cancello')],
    }
    expect(names(await ask(home).provider.camera({ camera: 'camera' }))).toEqual(['Letto'])
    expect(names(await ask(home).provider.camera({ camera: 'telecamere' }))).toHaveLength(2)
    const named = ask(fleet(cam(1, 'Camera'), cam(2, 'Cancello')))
    expect(names(await named.provider.camera({ camera: 'Camera' }))).toEqual(['Camera'])
    // With neither, the word means all of them.
    const plain = ask(fleet(cam(1, 'Letto'), cam(2, 'Cancello')))
    expect(names(await plain.provider.camera({ camera: 'camera' }))).toHaveLength(2)
  })

  it('asks which one when a name fits several, and takes the one that has exactly that name', async () => {
    const { provider, pictures } = ask(fleet(cam(1, 'Giardino'), cam(2, 'Giardino nord')))
    expect(names(await provider.camera({ camera: 'giardino' }))).toEqual(['Giardino'])
    const two = ask(fleet(cam(1, 'Giardino sud'), cam(2, 'Giardino nord')))
    const answer = await two.provider.camera({ camera: 'giardino' })
    expect(answer.block).toBeNull()
    expect(answer.hint).toBe('Ask which camera is meant. There are: Giardino sud, Giardino nord.')
    expect(two.pictures()).toEqual([])
    expect(pictures()).toEqual([1])
  })

  const six = () => [1, 2, 3, 4, 5, 6].map((id) => cam(id, `Posto ${id}`))
  const FIRST = ['Posto 1', 'Posto 2', 'Posto 3', 'Posto 4']

  it.each([
    [undefined],
    [''],
    ['*'],
    ['tutte'],
    ['tutte le telecamere'],
    ['Tutte le telecamere di casa'],
    ['telecamere'],
    ['le telecamere'],
    ['ogni telecamera'],
    ['all'],
    ['all cameras'],
    ['all the cameras'],
    ['every camera'],
    ['cameras'],
    ['alle Kameras'],
  ])('all of them are meant by %j', async (said) => {
    const question = HomeCameraInputSchema.parse(withoutBlanks({ camera: said }, null))
    const answer = await ask(fleet(...six())).provider.camera(question)
    expect(names(answer)).toEqual(FIRST)
    expect(answer).toMatchObject({ about: { count: 6 }, more: 2 })
  })

  it('all of a place are the ones there, not a question back', async () => {
    const { provider } = ask(
      fleet(cam(1, 'Camera giardino sud'), cam(2, 'Camera giardino nord'), cam(3, 'Cancello')),
    )
    const answer = await provider.camera({ camera: 'tutte le telecamere del giardino' })
    expect(names(answer)).toEqual(['Camera giardino sud', 'Camera giardino nord'])
    const some = await provider.camera({ camera: 'tutte giardino' })
    expect(names(some)).toEqual(['Camera giardino sud', 'Camera giardino nord'])
  })

  it('a camera with such a word in its name is still found by it', async () => {
    const { provider } = ask(fleet(cam(1, 'Vista tutta casa'), cam(2, 'Cancello')))
    expect(names(await provider.camera({ camera: 'vista tutta casa' }))).toEqual([
      'Vista tutta casa',
    ])
  })

  it.each([
    ['Casa', 'casa'],
    ['Casa', 'telecamera casa'],
    ['Casa', 'la telecamera di casa'],
    ['Tutti', 'telecamera tutti'],
  ])('the room %s is still a room in %j', async (room, said) => {
    const { provider } = ask({
      areas: async () => [{ id: 'a-1', name: room }],
      devices: async () => [cam(1, 'Uno', { areaId: 'a-1' }), cam(2, 'Due'), cam(3, 'Tre')],
    })
    expect(names(await provider.camera({ camera: said }))).toEqual(['Uno'])
  })

  it.each([
    ['Casa ingresso', 'casa'],
    ['Casa ingresso', 'telecamera casa'],
    ['House front', 'house'],
    ['House front', 'house camera'],
  ])('the camera %s is still found by %j', async (name, said) => {
    const { provider } = ask(fleet(cam(1, name), cam(2, 'Due'), cam(3, 'Tre')))
    expect(names(await provider.camera({ camera: said }))).toEqual([name])
  })

  it.each([
    ['all', 'Alley'],
    ['all cameras', 'Alley'],
    ['tutte le telecamere', 'Vista tutti'],
    ['tutte le telecamere di casa', 'Casa ingresso'],
  ])('%j is all of them with a camera %s as well', async (said, name) => {
    const { provider } = ask(fleet(cam(1, name), cam(2, 'Due')))
    expect(names(await provider.camera({ camera: said }))).toEqual([name, 'Due'])
  })

  it('does not take a camera for the kind when another one carries the word', async () => {
    const { provider } = ask(fleet(cam(1, 'Casa ingresso'), cam(2, 'Telecamera 2')))
    expect(names(await provider.camera({ camera: 'telecamera casa' }))).toEqual(['Casa ingresso'])
  })

  it.each([
    'piscina',
    'tutte le telecamere in piscina',
    'gardino',
  ])('a place nobody has names the cameras there are, and counts nothing: %s', async (said) => {
    const answer = await ask().provider.camera({ camera: said })
    expect(answer).toMatchObject({ about: { count: null }, block: null })
    expect(answer.hint).toContain('No camera has that name or place.')
    expect(answer.hint).toContain('Camera giardino')
    expect(answer.hint).toContain('Camera garage')
    expect(answer.hint).toContain('Never say that no camera is on')
  })

  it('says that there is no camera at all', async () => {
    const answer = await ask(fleet()).provider.camera({ camera: 'x' })
    expect(answer).toMatchObject({ about: { count: 0 }, hint: 'There is no camera.' })
  })

  it('shows four of all of them, and says how many it left out', async () => {
    const seven = [1, 2, 3, 4, 5, 6, 7].map((id) => cam(id, `Posto ${id}`, { disabled: id === 1 }))
    const { provider, pictures } = ask(fleet(...seven))
    const answer = await provider.camera({ camera: 'telecamere' })
    // One that is switched off has nothing to show: the others come first.
    expect(names(answer)).toEqual(['Posto 2', 'Posto 3', 'Posto 4', 'Posto 5'])
    expect(answer.more).toBe(7 - HOME_READ_MAX_PICTURES)
    expect(answer.hint).toContain('Only 4 of 7 cameras are shown: say so.')
    expect(pictures()).toHaveLength(4)
  })
})

describe('what is said of a picture', () => {
  const one = async (over: Partial<HomeReads>) => {
    const asked = ask(over)
    const answer = await asked.provider.camera({ camera: 'garage' })
    return { ...asked, answer, camera: cameras(answer)[0] }
  }

  it('never what is in it, and never where it is', async () => {
    const { answer } = await one({})
    expect(answer.hint).toContain('You do not see the picture: never say what is in it')
    expect(JSON.stringify(answer)).not.toMatch(/url|http|\/addon\//i)
  })

  it('waits a moment for a new one, and says when only an older one came', async () => {
    const old = pictureOf({ capturedAt: at(13, 5), ageMs: 85 * 60_000 })
    const answers = [old, pictureOf()]
    const came = await one({ picture: async () => answers.shift() ?? null })
    expect(came.camera).toMatchObject({ picture: 'now', why: null })
    expect(came.waited).toHaveLength(1)
    const never = await one({ picture: async () => old })
    expect(never.camera).toMatchObject({ picture: 'kept', takenAt: '13:05', why: null })
    expect(never.pictures()).toEqual([9, 9, 9])
  })

  it('a battery camera is asked once: asleep, it keeps its last picture', async () => {
    const last = { capturedAt: at(22, 10, 26), ageMs: 16 * 3_600_000, battery: true }
    const asleep = await one({ picture: async () => pictureOf({ ...last, state: 'sleeping' }) })
    expect(asleep.camera).toMatchObject({
      picture: 'kept',
      takenAt: '2026-12-26 22:10',
      why: 'asleep',
    })
    expect(asleep.pictures()).toEqual([9])
    const awake = await one({ picture: async () => pictureOf(last) })
    expect(awake.camera).toMatchObject({ picture: 'kept', why: null })
    expect(awake.pictures()).toEqual([9])
  })

  it('one that is switched off shows nothing, not even what it has', async () => {
    const off = await one({ picture: async () => pictureOf({ state: 'disabled' }) })
    expect(off.camera).toMatchObject({ picture: 'none', takenAt: null, why: 'switched_off' })
  })

  it.each([
    'offline',
    'unreachable',
  ] as const)('one that is %s shows its last one', async (state) => {
    const { camera } = await one({
      picture: async () => pictureOf({ capturedAt: at(9), ageMs: 5 * 3_600_000, state }),
    })
    expect(camera).toMatchObject({ picture: 'kept', takenAt: '09:00', why: 'offline' })
  })

  it('one that never took any says so', async () => {
    const { camera } = await one({
      picture: async () => pictureOf({ capturedAt: null, ageMs: null }),
    })
    expect(camera).toMatchObject({ picture: 'none', takenAt: null, why: 'no_picture' })
  })
})

describe('a camera this person may not see', () => {
  it('is answered like one that does not exist', async () => {
    const refused = ask({ picture: async () => null })
    const answer = await refused.provider.camera({ camera: 'garage' })
    const others = madeUpHome()
    const absent = await ask({
      devices: async () => (await others.devices()).filter(({ id }) => id !== 9),
    }).provider.camera({ camera: 'garage' })
    expect(answer).toEqual(absent)
    expect(JSON.stringify(answer)).not.toContain('Camera garage')
  })

  it.each([
    ['by its room', [cam(2, 'Cancello', { areaId: 'a-garden' })]],
    ['by part of its name', [cam(2, 'Giardino nord')]],
    ['by part of their names', [cam(2, 'Giardino nord'), cam(3, 'Giardino sud')]],
    ['not at all', [cam(2, 'Cancello')]],
  ])('leaves the word to the others: one that fits %s', async (_how, others) => {
    const seen = async (id: number) => (id === 1 ? null : pictureOf())
    const refused = ask({ ...fleet(cam(1, 'Giardino'), ...others), picture: seen })
    const absent = ask({ ...fleet(...others), picture: seen })
    expect(await refused.provider.camera({ camera: 'giardino' })).toEqual(
      await absent.provider.camera({ camera: 'giardino' }),
    )
    // Nobody is asked twice for it.
    expect(new Set(refused.pictures()).size).toBe(refused.pictures().length)
  })

  it('leaves nothing behind when it is the only one', async () => {
    const refused = ask({ ...fleet(cam(1, 'Sola')), picture: async () => null })
    expect(await refused.provider.camera({})).toEqual(await ask(fleet()).provider.camera({}))
  })

  it('does not take the place of one that can be shown', async () => {
    const six = [1, 2, 3, 4, 5, 6].map((id) => cam(id, `Posto ${id}`))
    const picture = async (id: number) => (id <= 2 ? null : pictureOf())
    const answer = await ask({ ...fleet(...six), picture }).provider.camera({
      camera: 'telecamere',
    })
    expect(names(answer)).toEqual(['Posto 3', 'Posto 4', 'Posto 5', 'Posto 6'])
    expect(answer).toMatchObject({ about: { count: 4 }, more: 0 })
  })

  it('is left out of all of them, uncounted', async () => {
    const { provider } = ask({ picture: async (id) => (id === 9 ? null : pictureOf()) })
    const answer = await provider.camera({ camera: 'telecamere' })
    expect(names(answer)).toEqual(['Camera giardino'])
    expect(answer).toMatchObject({ about: { count: 1 }, more: 0 })
  })
})

describe('a hub that does not answer', () => {
  it('names the camera it did not answer for, and fails when it was the only one', async () => {
    const picture = async (id: number) => {
      if (id === 9) throw new Error('x')
      return pictureOf()
    }
    const answer = await ask({ picture }).provider.camera({ camera: 'telecamere' })
    expect(names(answer)).toEqual(['Camera giardino'])
    expect(answer.unread).toEqual({
      count: 1,
      items: [{ name: 'Camera garage', reason: 'no_answer', since: null }],
    })
    await expect(ask({ picture }).provider.camera({ camera: 'garage' })).rejects.toThrow()
  })
})
