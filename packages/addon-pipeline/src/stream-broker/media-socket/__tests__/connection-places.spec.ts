/**
 * Which place a new connection may have when clients are gone without a word (planning#1368).
 *
 * Disarm (run): without the second question in `reserve` -> "is not one for the app".
 */
import type { ConnectionPlace, MediaReach } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import type { MediaCarrier } from '../../media-session/index.js'
import { MEDIA_SOCKET_DEFAULTS } from '../limits.js'
import { MediaConnections } from '../media-connections.js'

const REACH: MediaReach = {
  live: new Set(),
  recordings: new Set(),
  clips: new Set(),
  talk: new Set(),
}

function placesOfTwo() {
  const connections = new MediaConnections({
    settings: () => ({ ...MEDIA_SOCKET_DEFAULTS, connectionsPerPerson: 2 }),
    liveProtocolDefault: () => 'hub',
    logger: specLogger(),
    openerFor: () => ({ open: () => Promise.reject(new Error('nothing is opened here')) }),
  })
  const callerOf = (connectionId: string, place: ConnectionPlace) => ({
    ...{ connectionId, place, userId: 'ann', username: 'ann', credentialKey: null, reach: REACH },
  })
  const goneCarrier = (connectionId: string): MediaCarrier => ({
    kind: 'data-channel',
    send: () => {},
    close: () => {},
    giveUpIfGone: () => {
      connections.free(connectionId)
      return true
    },
  })
  return {
    reserve: (id: string, place: ConnectionPlace) => connections.reserve(callerOf(id, place)),
    /** One that is open, and whose client does not answer any more. */
    gone: (id: string, place: ConnectionPlace): void => {
      expect(connections.reserve(callerOf(id, place))).toBeNull()
      connections.start(callerOf(id, place), () => goneCarrier(id))
    },
    connections,
  }
}

describe('the places of a person', () => {
  it('the place of a gone live view is not one for the app while the app has all of its own', () => {
    const { reserve, gone, connections } = placesOfTwo()
    expect(reserve('app-1', 'app')).toBeNull()
    expect(reserve('app-2', 'app')).toBeNull()
    gone('view', 'live-view')
    expect(reserve('app-3', 'app')).toBe('person')
    expect(connections.size).toBe(2)
  })

  it('gone ones are given up until there is room, and no more than that', () => {
    const { reserve, gone, connections } = placesOfTwo()
    gone('app-1', 'app')
    gone('app-2', 'app')
    gone('view', 'live-view')
    expect(reserve('app-3', 'app')).toBeNull()
    expect(connections.size).toBe(2)
  })
})
