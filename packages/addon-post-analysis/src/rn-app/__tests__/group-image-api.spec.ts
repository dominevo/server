import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', () => ({ useKitFileUpload: undefined }))

import { addressProblem, groupImageApi, type ImageCaller } from '../group-image-api.js'

const ID = `art_${'A'.repeat(22)}`
const FILE = { kind: 'file', handle: 'h1', name: 'face.png', mimeType: 'image/png' } as const
const CROP = { x: 0, y: 0, size: 1 }
type Sent = Awaited<ReturnType<NonNullable<ImageCaller['upload']>['uploadFile']>>

function world(answers: Readonly<Record<string, unknown>>, sent?: Sent) {
  const calls: unknown[] = []
  const api = groupImageApi({
    mutate: async (cap, method, input) => {
      calls.push([cap, method, input])
      const answer = answers[method]
      if (answer instanceof Error) throw answer
      return answer
    },
    upload: {
      uploadFile: async (handle, request) => {
        calls.push(['PUT', handle, request])
        return sent ?? { ok: false, failure: 'network', status: null, body: '' }
      },
    },
    hubUrl: (path) => `https://hub.example.com${path}`,
    authHeaders: () => ({ Authorization: 'Bearer x' }),
  })
  return { api, calls }
}
const TICKET = { requestImageUpload: { ok: true, ticket: 't', path: 'up/1', expiresAt: 1 } }

describe('a file of this device', () => {
  it('is sent with the ticket to the one artifact route, as what it is', async () => {
    const body = JSON.stringify({ id: ID, width: 40, height: 20, kind: 'x' })
    const { api, calls } = world(TICKET, { ok: true, status: 200, body })
    expect(await api.stage('g1', FILE)).toEqual({
      ok: true,
      image: { artifactId: ID, size: { width: 40, height: 20 } },
    })
    expect(calls).toEqual([
      ['notificationGroups', 'requestImageUpload', { groupId: 'g1' }],
      [
        'PUT',
        'h1',
        {
          url: 'https://hub.example.com/addon/artifacts/a/up/1',
          method: 'PUT',
          headers: { Authorization: 'Bearer x', 'content-type': 'image/png' },
        },
      ],
    ])
  })
  it('gives back the reason the hub said, or how the transfer ended', async () => {
    const refused = {
      ok: false,
      failure: 'http',
      status: 413,
      body: '{"reason":"too-large"}',
    } as const
    expect(await world(TICKET, refused).api.stage('g1', FILE)).toEqual({
      ok: false,
      reason: 'too-large',
    })
    const html = { ...refused, body: '<html>' }
    expect(await world(TICKET, html).api.stage('g1', FILE)).toMatchObject({ reason: 'http' })
    expect(await world(TICKET).api.stage('g1', FILE)).toMatchObject({ reason: 'network' })
  })
  it('is not sent when there is no ticket', async () => {
    const { api, calls } = world({ requestImageUpload: { ok: false, reason: 'not-yours' } })
    expect(await api.stage('g1', FILE)).toEqual({ ok: false, reason: 'not-yours' })
    expect(calls).toHaveLength(1)
  })
})

describe('an address', () => {
  const url = { kind: 'url', url: 'https://example.com/a.png', centred: false } as const
  it('is read by the hub; a size it does not know is unknown, not zero', async () => {
    const { api } = world({ importImageUrl: { ok: true, artifact: { id: ID } } })
    expect(await api.stage('g1', url)).toEqual({ ok: true, image: { artifactId: ID, size: null } })
  })
  it('that fails as a call is an answer too', async () => {
    const error = new Error('notification-group.not-allowed')
    expect(await world({ importImageUrl: error }).api.stage('g1', url)).toEqual({
      ok: false,
      reason: 'failed',
      error,
    })
  })
  it.each([
    ['http://example.com/a.png', 'url-not-https'],
    ['example.com/a.png', 'url-not-https'],
    ['https://', 'url-invalid'],
    ['https://nowhere', 'url-invalid'],
    [' https://example.com/a.png ', null],
  ])('%s is judged before the hub is asked', (text, problem) => {
    expect(addressProblem(text)).toBe(problem)
  })
})

describe('using it', () => {
  it('names a new original, or frames again the one the group has', async () => {
    const { api, calls } = world({ setImage: { ok: true }, setImageCrop: { ok: true } })
    await api.use('g1', ID, CROP)
    await api.use('g1', null, CROP)
    expect(calls).toEqual([
      ['notificationGroups', 'setImage', { groupId: 'g1', artifactId: ID, crop: CROP }],
      ['notificationGroups', 'setImageCrop', { groupId: 'g1', crop: CROP }],
    ])
  })
})
