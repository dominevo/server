import { type AddonApi, EMPTY_MEDIA_COMMANDS, type MediaPlayerStatus } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { remoteSliceWriterOver } from '../remote-wiring.js'

const TV = 12
const LINKED = 13

const STATUS: MediaPlayerStatus = {
  state: 'standby',
  stateSource: 'assumed',
  assumedFields: ['state'],
  volumeLevel: null,
  isMuted: null,
  source: '',
  availableSources: [],
  sources: [],
  keys: [],
  currentMedia: null,
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  positionUpdatedAt: null,
  contentId: null,
  idleReason: null,
  lastChangedAt: 1,
}

function hub(slice: Record<string, unknown> | null) {
  const writes: { readonly deviceId: number; readonly capName: string }[] = []
  const api = {
    deviceState: {
      getCapSlice: { query: async () => slice },
      setCapSlice: {
        mutate: async (input: { readonly deviceId: number; readonly capName: string }) => {
          writes.push({ deviceId: input.deviceId, capName: input.capName })
        },
      },
    },
  }
  // A structural fake of the two calls the writer makes; the writer is typed against the full api.
  const asApi = (): AddonApi | undefined => Object.assign(Object.create(null), api)
  const writer = remoteSliceWriterOver(
    {
      listDeviceStoreIds: async () => [TV, 99, LINKED],
      readDeviceStoreBatch: async () =>
        new Map([
          [TV, { 'media-commands': EMPTY_MEDIA_COMMANDS }],
          [99, { other: 1 }],
          [LINKED, { remote: { layoutTemplateId: 'tpl-1' } }],
        ]),
    },
    asApi,
  )
  return { writer, writes }
}

describe('remoteSliceWriterOver', () => {
  it('lists the devices that carry a remote configuration: a command map or a layout link', async () => {
    expect(await hub(null).writer.devices()).toEqual([TV, LINKED])
  })

  it('writes the media-player slice through deviceState when none exists', async () => {
    const h = hub(null)
    await h.writer.publish(TV, STATUS)
    expect(h.writes).toEqual([{ deviceId: TV, capName: 'media-player' }])
  })

  it('writes when the state differs and skips when only the change stamp moved', async () => {
    const same = hub({ ...STATUS, lastChangedAt: 999 })
    await same.writer.publish(TV, STATUS)
    expect(same.writes).toEqual([])
    const differs = hub({ ...STATUS, state: 'off' })
    await differs.writer.publish(TV, STATUS)
    expect(differs.writes).toHaveLength(1)
  })
})
