import { describe, expect, it } from 'vitest'
import { elsewhereLine, elsewhereShells, shellsPollOn } from '../net-elsewhere.js'
import { adoptShell, emptySession, openHost } from '../net-session.js'

const HOSTS = [
  { id: 'nas', label: 'NAS', terminal: { ssh: true }, shares: [] },
  { id: 'pi', label: 'Pi', terminal: { ssh: true }, shares: [] },
]
const shell = (sessionId: string, hostId: string, extra: Record<string, unknown> = {}) => ({
  sessionId,
  hostId,
  startedAt: 1,
  lastActivityAt: 5,
  attached: true,
  ...extra,
})
let n = 0
const nextId = (): string => `s${n++}`

describe('the shells open on another device', () => {
  it('lists what the hub holds for this person and this device does not show', () => {
    const mine = adoptShell(
      emptySession(),
      HOSTS[0]!,
      { sessionId: 'here', graceMs: 1000 },
      nextId,
      10,
    )
    const rows = elsewhereShells(
      [
        shell('here', 'nas'),
        shell('there', 'pi', { deviceName: 'Phone' }),
        shell('held', 'nas', { attached: false }),
      ],
      mine,
      HOSTS,
    )
    expect(rows).toEqual([
      { sessionId: 'held', hostId: 'nas', hostLabel: 'NAS', attached: false, deviceName: null },
      { sessionId: 'there', hostId: 'pi', hostLabel: 'Pi', attached: true, deviceName: 'Phone' },
    ])
  })
  it('leaves out a shell that already ended and one of a machine that is gone', () => {
    expect(
      elsewhereShells(
        [shell('x', 'nas', { exited: { code: 0 } }), shell('y', 'removed')],
        emptySession(),
        HOSTS,
      ),
    ).toEqual([])
  })
})

describe('bringing a shell here', () => {
  it('opens its machine and binds a shell to the session the hub holds, never a new one', () => {
    const next = adoptShell(
      emptySession(),
      HOSTS[1]!,
      { sessionId: 'there', graceMs: 60_000 },
      nextId,
      99,
    )
    const tab = next.tabs.find((t) => t.hostId === 'pi')
    expect(next.active).toBe('pi')
    expect(tab?.section).toBe('terminal')
    expect(tab?.shells).toHaveLength(1)
    expect(tab?.shells[0]).toMatchObject({
      sessionId: 'there',
      graceMs: 60_000,
      lastSeenAt: 99,
      end: null,
    })
    expect(tab?.activeShell).toBe(tab?.shells[0]?.id)
  })
  it('adds to a machine that is already open and shows the adopted shell', () => {
    const open = openHost(emptySession(), HOSTS[0]!, nextId)
    const next = adoptShell(open, HOSTS[0]!, { sessionId: 'there', graceMs: 1 }, nextId, 5)
    const tab = next.tabs[0]!
    expect(tab.shells).toHaveLength(2)
    expect(tab.shells.find((s) => s.id === tab.activeShell)?.sessionId).toBe('there')
  })
  it('does not adopt the same session twice', () => {
    const once = adoptShell(
      emptySession(),
      HOSTS[0]!,
      { sessionId: 'there', graceMs: 1 },
      nextId,
      5,
    )
    const twice = adoptShell(once, HOSTS[0]!, { sessionId: 'there', graceMs: 1 }, nextId, 6)
    expect(twice.tabs[0]!.shells).toHaveLength(1)
  })
})

describe('where a shell held elsewhere is', () => {
  const row = { sessionId: 's', hostId: 'nas', hostLabel: 'NAS' }

  it('names the device that shows it, or the one it was last on while the hub only holds it', () => {
    expect(elsewhereLine({ ...row, attached: true, deviceName: 'Phone' })).toEqual({
      key: 'net.elsewhere.shown',
      device: 'Phone',
    })
    expect(elsewhereLine({ ...row, attached: false, deviceName: 'Phone' })).toEqual({
      key: 'net.elsewhere.heldOn',
      device: 'Phone',
    })
  })

  it('says so plainly when the hub knows no device', () => {
    expect(elsewhereLine({ ...row, attached: true, deviceName: null }).key).toBe(
      'net.elsewhere.shownUnknown',
    )
    expect(elsewhereLine({ ...row, attached: false, deviceName: null }).key).toBe(
      'net.elsewhere.held',
    )
  })
})

describe('reading the shells open elsewhere', () => {
  it('asks the hub only while the terminal is the page and the app is the one on screen', () => {
    expect(shellsPollOn(true, true)).toBe(true)
    // The frame is kept mounted behind another app: nothing is asked.
    expect(shellsPollOn(true, false)).toBe(false)
    expect(shellsPollOn(false, true)).toBe(false)
  })
})
