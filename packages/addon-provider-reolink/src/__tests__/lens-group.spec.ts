import { describe, expect, it, vi } from 'vitest'
import {
  isLensRoutedEvent,
  type LensConnection,
  type LensMember,
  LensGroups,
} from '../lens-group.js'

const connection: LensConnection = {
  host: '192.0.2.10',
  port: 9000,
  username: 'admin',
  password: 'pw',
  transport: 'tcp',
}

function member(key: 'wide' | 'tele'): LensMember & {
  online: ReturnType<typeof vi.fn>
  sleep: ReturnType<typeof vi.fn>
} {
  const online = vi.fn()
  const sleep = vi.fn()
  return {
    key,
    ownsMotion: key === 'wide',
    switchedOff: false,
    markOnline: online,
    applyHubSleepState: sleep,
    handleSimpleEvent: vi.fn(),
    sessionReady: vi.fn(),
    online,
    sleep,
  }
}

describe('LensGroups — the one connection of a multi-lens camera', () => {
  it('answers the connection the container published, read live', () => {
    const groups = new LensGroups<object>()
    let current = connection
    groups.publishConnection('mac-1', () => current)
    expect(groups.connectionOf('mac-1')?.host).toBe('192.0.2.10')
    current = { ...connection, host: '192.0.2.11' }
    expect(groups.connectionOf('mac-1')?.host).toBe('192.0.2.11')
  })

  it('knows nothing of a group nobody published (never a guess)', () => {
    const groups = new LensGroups<object>()
    expect(groups.connectionOf('mac-9')).toBeNull()
    expect(groups.ownerOf('mac-9')).toBeNull()
  })

  it('hands the tele lens the session its owner opened', async () => {
    const groups = new LensGroups<object>()
    const api = { id: 'api' }
    const owner = { getApi: async () => api }
    groups.setOwner('mac-1', owner)
    expect(groups.ownerOf('mac-1')).toBe(owner)
  })

  it('a stale owner cannot clear its successor (a re-sync replaces, never drops)', () => {
    const groups = new LensGroups<object>()
    const oldOwner = { getApi: async () => ({}) }
    const newOwner = { getApi: async () => ({}) }
    groups.setOwner('g', oldOwner)
    groups.setOwner('g', newOwner)
    groups.clearOwner('g', oldOwner)
    expect(groups.ownerOf('g')).toBe(newOwner)
    groups.clearOwner('g', newOwner)
    expect(groups.ownerOf('g')).toBeNull()
  })

  it('mirrors online to the other lenses, never back to the origin', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const tele = member('tele')
    groups.attach('g', wide)
    groups.attach('g', tele)
    groups.mirrorOnline('g', wide, true)
    expect(tele.online).toHaveBeenCalledExactlyOnceWith(true)
    expect(wide.online).not.toHaveBeenCalled()
  })

  it('mirrors sleep the same way', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const tele = member('tele')
    groups.attach('g', wide)
    groups.attach('g', tele)
    groups.mirrorSleep('g', wide, true)
    expect(tele.sleep).toHaveBeenCalledExactlyOnceWith(true)
    expect(wide.sleep).not.toHaveBeenCalled()
  })

  it('re-attaching a lens replaces it; detaching the stale copy keeps the new one', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const teleOld = member('tele')
    const teleNew = member('tele')
    groups.attach('g', wide)
    groups.attach('g', teleOld)
    groups.attach('g', teleNew)
    groups.detach('g', teleOld)
    groups.mirrorOnline('g', wide, false)
    expect(teleNew.online).toHaveBeenCalledExactlyOnceWith(false)
    expect(teleOld.online).not.toHaveBeenCalled()
  })

  it('a mirror to a group with no other lens is a no-op', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    groups.attach('g', wide)
    expect(() => groups.mirrorOnline('g', wide, true)).not.toThrow()
    expect(() => groups.mirrorOnline('nobody', wide, true)).not.toThrow()
  })

  it('forgets the connection only for the container that published it', () => {
    const groups = new LensGroups<object>()
    const first = () => connection
    const second = () => ({ ...connection, host: '192.0.2.99' })
    groups.publishConnection('g', first)
    groups.publishConnection('g', second)
    groups.dropConnection('g', first)
    expect(groups.connectionOf('g')?.host).toBe('192.0.2.99')
    groups.dropConnection('g', second)
    expect(groups.connectionOf('g')).toBeNull()
  })
})

describe('LensGroups — the box state, the container and the events', () => {
  it('the container follows what the speaking lens mirrors', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const observer = { markOnline: vi.fn(), applyHubSleepState: vi.fn() }
    groups.attach('g', wide)
    groups.addObserver('g', observer)
    groups.mirrorOnline('g', wide, true)
    groups.mirrorSleep('g', wide, true)
    expect(observer.markOnline).toHaveBeenCalledExactlyOnceWith(true)
    expect(observer.applyHubSleepState).toHaveBeenCalledExactlyOnceWith(true)
    groups.removeObserver('g', observer)
    groups.mirrorOnline('g', wide, false)
    expect(observer.markOnline).toHaveBeenCalledTimes(1)
  })

  it('tells the other lenses, never the origin, that the session is up', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const tele = member('tele')
    groups.attach('g', wide)
    groups.attach('g', tele)
    groups.announceSession('g', wide)
    expect(tele.sessionReady).toHaveBeenCalledOnce()
    expect(wide.sessionReady).not.toHaveBeenCalled()
  })

  it('finds the other lens that owns motion', () => {
    const groups = new LensGroups<object>()
    const wide = member('wide')
    const tele = member('tele')
    groups.attach('g', wide)
    groups.attach('g', tele)
    expect(groups.motionOwnerOf('g', tele)).toBe(wide)
    expect(groups.motionOwnerOf('g', wide)).toBeNull()
  })

  it('routes detections, not connectivity, to the lens that owns motion', () => {
    expect(isLensRoutedEvent('motion')).toBe(true)
    expect(isLensRoutedEvent('people')).toBe(true)
    expect(isLensRoutedEvent('sleeping')).toBe(false)
    expect(isLensRoutedEvent('online')).toBe(false)
    expect(isLensRoutedEvent('battery')).toBe(false)
  })
})

describe('LensGroups — an entry with only an observer is kept', () => {
  it('survives both lenses detaching, and still reaches the container on reattach', () => {
    const groups = new LensGroups<object>()
    const observer = { markOnline: vi.fn(), applyHubSleepState: vi.fn() }
    groups.addObserver('g', observer)
    const first = member('wide')
    groups.attach('g', first)
    groups.detach('g', first)
    const second = member('wide')
    groups.attach('g', second)
    groups.mirrorSleep('g', second, true)
    expect(observer.applyHubSleepState).toHaveBeenCalledExactlyOnceWith(true)
  })
})
