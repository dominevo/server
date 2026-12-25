/**
 * Slice A of planning#765 opens NOTHING: a person a dashboard is shared with sees its document and
 * reaches none of its devices. The index already answers what the dashboard would offer them; no
 * verdict reads it yet. The control below proves the calls are ones a real grant does open.
 */
import type { GrantItem } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { authorize, type AuthPrincipal } from '../../../../auth/authorize.js'
import type { DeviceScopeLookup } from '../../../../auth/scope-access.js'
import {
  installPolicy,
  removePolicy,
} from '../../../../auth/__tests__/__fixtures__/feature-policy-fixture.js'
import { ALICE, camera, chart, doc, make, tile, world } from './support.js'

const CAMERA = 7
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}
const PATHS = [
  'deviceTiles.getDetail',
  'deviceState.getSnapshot',
  'switch.getStatus',
  'switch.setState',
  'snapshot.getSnapshot',
  'webrtcSession.createSession',
  'deviceHistory.query',
] as const

function opened(items: readonly GrantItem[]): readonly string[] {
  const bob: AuthPrincipal = {
    subjectId: 'bob',
    scopes: [{ type: 'grants', items: [...items] }],
    isAdmin: false,
    interactive: true,
  }
  return PATHS.filter(
    (path) => authorize(bob, { kind: 'procedure', path, input: { deviceId: CAMERA }, lookup }).ok,
  )
}

describe('a shared dashboard opens no device yet', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('for a viewer and for an editor', async () => {
    const w = await world({ rights: { alice: { sees: [CAMERA] } } })
    const content = doc('Mine', [
      tile('widget01', CAMERA),
      camera('widget02', CAMERA),
      chart('widget03', CAMERA),
    ])
    const id = await make(w, ALICE, content)
    for (const level of ['view', 'edit'] as const) {
      await w.share(id, 'bob', level)
      expect(w.service.index.offersOf('bob', CAMERA)).toEqual([
        {
          dashboardId: id,
          ownerUserId: 'alice',
          access: level,
          use: { level: 'command', camera: true, chart: true },
        },
      ])
      expect(opened([])).toEqual([])
    }
  })

  it('control: a grant on the device does open calls of the same list', () => {
    expect(opened([{ kind: 'device', deviceId: CAMERA }])).toEqual(
      expect.arrayContaining(['switch.getStatus', 'snapshot.getSnapshot']),
    )
  })
})
