/**
 * D1130 guards: every method's person role is legal and pinned, and the viewer
 * app's calls are reachable by a person in the section that makes them.
 */
import { describe, expect, it } from 'vitest'
import { roleViolations } from '../check-method-roles.ts'
import { extractCalls, refusedCalls } from '../check-viewer-calls-allowed.ts'

describe('check-method-roles', () => {
  it('the current labels have no violation', () => {
    expect(roleViolations()).toEqual([])
  })
})

describe('check-viewer-calls-allowed', () => {
  it('extracts helper calls (multi-line, generic first arg), typed-client calls and addons.custom', () => {
    const src = [
      'await capQuery(',
      '  system.trpcClient as unknown as Record<string, unknown>,',
      "  'deviceManager',",
      "  'listAll',",
      '  {},',
      ')',
      'await client.turnProvider.getTurnServers.query()',
      'const fn = (client.addons as Record<string, unknown> | null)?.custom',
      "await capQuery(c, 'notACap', 'nope')",
    ].join('\n')
    expect(extractCalls(src, 'data/x.ts').map((c) => c.path)).toEqual([
      'deviceManager.listAll',
      'turnProvider.getTurnServers',
      'addons.custom',
    ])
  })

  it('a baseline file may call viewer methods only', () => {
    const refused = refusedCalls([
      { path: 'deviceManager.listAll', file: 'data/use-cameras.ts' },
      { path: 'userManagement.listUsers', file: 'data/use-cameras.ts' },
      { path: 'faceGallery.listRecentFaces', file: 'data/use-cameras.ts' },
    ])
    expect(refused.map((r) => r.call.path)).toEqual([
      'userManagement.listUsers',
      'faceGallery.listRecentFaces',
    ])
  })

  it("an app section may call its own addon's methods, not another's", () => {
    const refused = refusedCalls([
      { path: 'faceGallery.listRecentFaces', file: 'screens/faces/FaceReviewScreen.tsx' },
      { path: 'mediaLibrary.getItem', file: 'screens/faces/FaceReviewScreen.tsx' },
    ])
    expect(refused.map((r) => `${r.call.path} ${r.section}`)).toEqual([
      'mediaLibrary.getItem app:pipeline-analytics',
    ])
  })

  it('a gated app call in a baseline file passes for its own addon only', () => {
    const file = 'components/camera/theater/detail/use-face-info.ts'
    expect(refusedCalls([{ path: 'faceGallery.assignFace', file }])).toEqual([])
    expect(refusedCalls([{ path: 'mediaLibrary.getItem', file }]).map((r) => r.call.path)).toEqual([
      'mediaLibrary.getItem',
    ])
  })

  it('an admin section is not checked', () => {
    expect(refusedCalls([{ path: 'userManagement.listUsers', file: 'data/use-users.ts' }])).toEqual(
      [],
    )
  })
})
