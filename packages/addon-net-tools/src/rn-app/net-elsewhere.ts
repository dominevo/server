/**
 * net-elsewhere — the shells the hub holds for this person that this device does not show, pure. They were
 * opened on another device (or by this one before its session was cleared); "bring it here" attaches to one,
 * and the hub then takes it from wherever it was shown: a shell is on one device at a time.
 */
import type { NetSession } from './net-session.js'

/** The slice of `net-hosts.listMyShells` this module reads. */
export interface HeldShell {
  readonly sessionId: string
  readonly hostId: string
  readonly attached: boolean
  readonly lastActivityAt: number
  readonly exited?: unknown
  /** The device that opened or last attached it, when the hub knows. */
  readonly deviceName?: string | undefined
}

export interface ElsewhereShell {
  readonly sessionId: string
  readonly hostId: string
  readonly hostLabel: string
  /** A device shows it right now; else the hub only holds it. */
  readonly attached: boolean
  readonly deviceName: string | null
}

/** The slice of a machine this module reads. */
export interface NamedHost {
  readonly id: string
  readonly label: string
}

/**
 * Whether the list of shells open elsewhere is read, and read again every half minute: only while the
 * terminal is the page AND the app is the one on screen. A frame kept mounted behind another app asks nothing.
 */
export function shellsPollOn(terminalOn: boolean, frameActive: boolean): boolean {
  return terminalOn && frameActive
}

export function elsewhereShells(
  held: readonly HeldShell[],
  session: NetSession,
  hosts: readonly NamedHost[],
): readonly ElsewhereShell[] {
  const here = new Set(
    session.tabs.flatMap((tab) =>
      tab.shells.flatMap((s) => (s.sessionId === null ? [] : [s.sessionId])),
    ),
  )
  return held
    .filter((shell) => shell.exited === undefined && !here.has(shell.sessionId))
    .flatMap((shell): readonly ElsewhereShell[] => {
      const host = hosts.find((h) => h.id === shell.hostId)
      if (host === undefined) return []
      return [
        {
          sessionId: shell.sessionId,
          hostId: shell.hostId,
          hostLabel: host.label,
          attached: shell.attached,
          deviceName: shell.deviceName ?? null,
        },
      ]
    })
    .sort(
      (a, b) => a.hostLabel.localeCompare(b.hostLabel) || a.sessionId.localeCompare(b.sessionId),
    )
}

/** The line under a shell held elsewhere: which catalog key says where it is, and the device it names. */
export interface ElsewhereLine {
  readonly key:
    | 'net.elsewhere.shown'
    | 'net.elsewhere.shownUnknown'
    | 'net.elsewhere.heldOn'
    | 'net.elsewhere.held'
  readonly device: string | null
}

export function elsewhereLine(shell: ElsewhereShell): ElsewhereLine {
  const device = shell.deviceName
  if (shell.attached)
    return { key: device === null ? 'net.elsewhere.shownUnknown' : 'net.elsewhere.shown', device }
  return { key: device === null ? 'net.elsewhere.held' : 'net.elsewhere.heldOn', device }
}
