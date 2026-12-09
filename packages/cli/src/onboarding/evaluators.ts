/**
 * How each step of the onboarding flow is judged against the facts.
 *
 * The STEPS — their order, titles, pages and actions — are written in the
 * public docs and arrive through the manifest. What lives here, keyed by step
 * id, is only the judgement: done, missing, suggested, not needed, or unknown
 * with the reason. A step id the manifest has and this table does not is
 * answered `unknown` ("update the CLI") by the caller; a guard keeps the two
 * lists equal for the manifest this CLI ships with.
 *
 * `missing` means the READ ANSWERED and the thing is not there. A read that
 * failed is `unknown` with its reason, never `missing` (D315).
 */
import { capacityLabel, capacityLabelOf, plannedCameras } from './capacity-label.js'
import { mayWriteToLocation, ruleKindOf, type NcRuleKind } from '@dominevo/types'
import type { Read } from '../mcp/ops-hub.js'
import { volumeKey } from '../mcp/setup-locations.js'
import {
  NO_REMOTE_ACCESS_ADDON_WORDS,
  PASSKEY_NEEDS_HTTPS_WORDS,
  remoteAccessAbsent,
  remoteReachable,
  type CameraSetupFact,
  type RuleFact,
} from '../mcp/setup-wizard-reads.js'
import { wrapperNoun, type VersionProbe } from '../mcp/version-probe.js'
import type { HubFacts, NodeCapacity, OnboardingFacts } from './facts.js'

export type StepStatus = 'done' | 'missing' | 'suggested' | 'not-needed' | 'unknown'

export interface StepJudgement {
  readonly status: StepStatus
  readonly detail: string
  /** Why the step could not be judged; only with `unknown`. */
  readonly reason?: string
  /** The action of the step to start from, by its id in the manifest. */
  readonly focusAction?: string
}

export type StepEvaluator = (facts: OnboardingFacts) => StepJudgement

const UNCOVERED_LIMIT = 10
const ADMIN_ALERT_KINDS: readonly NcRuleKind[] = ['system', 'device-events', 'alarm', 'mixed']
const RECORDINGS_TYPE = 'recordings'
const BACKUPS_TYPE = 'backups'
/** Below this much free space, the volume recordings go to cannot hold even a day or two of footage. */
export const LOW_RECORDINGS_FREE_BYTES = 50 * 1024 ** 3

const unknown = (reason: string): StepJudgement => ({
  status: 'unknown',
  detail: 'could not be read',
  reason,
})

const failed = <T>(read: Read<T>): string | null => (read.ok ? null : read.reason)

/** A step that can only be judged against a hub. */
function onHub(judge: (hub: HubFacts, facts: OnboardingFacts) => StepJudgement): StepEvaluator {
  return (facts) =>
    facts.session.ok
      ? judge(facts.session.hub, facts)
      : {
          status: 'unknown',
          detail: 'judged once this machine has a session on the hub',
          reason: facts.session.message,
        }
}

const feasibility: StepEvaluator = (facts) => {
  const r = facts.remembered
  if (r !== null) {
    return {
      status: 'done',
      detail: `this computer (where the assistant runs) was checked ${r.cameras === null ? 'with no cameras yet (no count was given; ask how many to size for them)' : `for ${r.cameras} camera(s)`}: ${r.verdict} (provisional${r.measured ? '' : ', hardware not in the measured tables'})`,
    }
  }
  if (facts.session.ok) {
    return {
      status: 'done',
      detail:
        'a hub is already installed and answering; what it carries is measured in the detection step',
    }
  }
  return {
    status: 'missing',
    detail: 'this machine was not checked yet',
    focusAction: 'host-check',
  }
}

const install: StepEvaluator = (facts) => {
  if (facts.session.ok) {
    return {
      status: 'done',
      detail: `the hub at ${facts.session.hub.server} answers`,
    }
  }
  if (facts.remembered?.verdict === 'not-a-hub') {
    return {
      status: 'missing',
      detail: `the check said this machine should not be the hub (${facts.remembered.reasons[0] ?? 'see the feasibility answer'}); install the hub on another machine, or connect to one that exists. ${facts.session.message}`,
      focusAction: 'find-the-hub',
    }
  }
  if (facts.session.kind === 'unreachable') {
    return {
      status: 'missing',
      detail: `a hub is configured on this machine but it did not answer (${facts.session.message}). It is installed: do not reinstall, check that it is running and reachable, or connect to its current address.`,
      focusAction: 'find-the-hub',
    }
  }
  return {
    status: 'missing',
    detail: `no hub answers from this machine (${facts.session.message}). Not installed yet: install it. Already installed: find it and connect.`,
    focusAction: 'install-guide',
  }
}

const firstLogin: StepEvaluator = (facts) => {
  if (!facts.session.ok) {
    if (facts.session.kind === 'unreachable') {
      return {
        status: 'missing',
        detail: `the hub this machine is signed in to did not answer, so nothing can be judged yet: ${facts.session.message}`,
        focusAction: 'sign-in',
      }
    }
    return {
      status: 'missing',
      detail: `this machine is not signed in to a hub: ${facts.session.action}`,
      focusAction: 'sign-in',
    }
  }
  const hub = facts.session.hub
  if (hub.tier !== 'admin') {
    return {
      status: 'missing',
      detail: `this session is not an administrator's, so the rest of the setup cannot be read.${hub.adminHint === null ? '' : ` ${hub.adminHint}`}`,
      focusAction: 'sign-in',
    }
  }
  if (!hub.users.ok) return unknown(hub.users.reason)
  const admins = hub.users.value.filter((u) => u.isAdmin)
  if (admins.length === 0) return { status: 'missing', detail: 'no admin account exists' }
  if (hub.defaultPassword.ok && hub.defaultPassword.value) {
    return {
      status: 'missing',
      detail:
        'an admin account still has the default password (older hubs were created with admin / changeme)',
      focusAction: 'secure-admin',
    }
  }
  const secured = admins.filter((u) => u.totpEnabled || (hub.passkeys.get(u.id) ?? 0) > 0)
  if (secured.length > 0) {
    if (!hub.defaultPassword.ok) return unknown(hub.defaultPassword.reason)
    return {
      status: 'done',
      detail: `${secured.length} of ${admins.length} admin(s) sign in with 2FA or a passkey; the default password was replaced`,
    }
  }
  if (hub.passkeysFailed > 0) return unknown(`${hub.passkeysFailed} passkey read(s) failed`)
  const skipped =
    hub.passkeysSkipped > 0 ? ` (${hub.passkeysSkipped} admin(s) not checked for passkeys)` : ''
  const plainHttp =
    hub.plainHttpEndpoint.ok && hub.plainHttpEndpoint.value ? `; ${PASSKEY_NEEDS_HTTPS_WORDS}` : ''
  return {
    status: 'missing',
    detail: `no admin has 2FA or a passkey${skipped}${plainHttp}`,
    focusAction: 'secure-admin',
  }
}

/** The hub's own measured capacity, when the benchmark ran on it. */
export function hubCapacity(hub: HubFacts): NodeCapacity | null {
  if (!hub.capacity.ok) return null
  const hubId = hub.nodes.ok ? hub.nodes.value.hubId : null
  const own = hub.capacity.value.find((n) => n.nodeId === (hubId ?? 'hub'))
  return own !== undefined && own.capacity !== null ? own : null
}

const agents: StepEvaluator = onHub((hub, facts) => {
  if (!hub.nodes.ok) return unknown(hub.nodes.reason)
  const { agents: count, agentsOnline } = hub.nodes.value
  if (count > 0) {
    return {
      status: agentsOnline === count ? 'done' : 'missing',
      detail:
        agentsOnline === count
          ? `${count} agent(s), all online`
          : `${count - agentsOnline} of ${count} agent(s) are offline`,
    }
  }
  const measured = hubCapacity(hub)
  if (measured !== null && !measured.complete) {
    return {
      status: 'missing',
      detail: `the hub's node benchmark is incomplete (${measured.decode === null ? 'decode' : 'detection'} not measured): whether it needs an agent is not known yet`,
      focusAction: 'read-benchmark',
    }
  }
  if (measured !== null && measured.capacity !== null && hub.cameras.ok) {
    const cameras = hub.cameras.value.length
    return cameras > plannedCameras(measured.capacity)
      ? {
          status: 'missing',
          detail: `the hub was measured at ${capacityLabel(measured.capacity)} (limited by ${measured.limitedBy ?? 'an unmeasured plane'}) and holds ${cameras}: the rest need an agent`,
        }
      : {
          status: 'not-needed',
          detail: `the hub was measured at ${capacityLabel(measured.capacity)} and holds ${cameras}: hub only`,
        }
  }
  if (facts.remembered?.verdict === 'hub-plus-agents' && !facts.session.ok) {
    return {
      status: 'suggested',
      detail: `the check of this computer before install said hub plus agents (${facts.remembered.reasons[0] ?? 'provisional'}); that was an estimate — the node benchmark in the detection step measures it and settles this`,
    }
  }
  return {
    status: 'not-needed',
    detail:
      'nothing measured says this hub needs an agent yet; the node benchmark in the detection step settles it',
  }
})

const gib = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GiB`

type StorageLocationFact = Extract<HubFacts['locations'], { ok: true }>['value'][number]

/** Warnings the operator should hear even when a recordings location exists and accepts writes. */
function storageWarnings(locations: readonly StorageLocationFact[]): readonly string[] {
  const warnings: string[] = []
  const writable = locations.filter((l) => l.type === RECORDINGS_TYPE && mayWriteToLocation(l))
  const measured = writable.flatMap((l) => (l.capacity == null ? [] : [l.capacity.availableBytes]))
  // A volume that could not be measured is not a warning: unknown is never "low".
  if (measured.length > 0 && Math.max(...measured) < LOW_RECORDINGS_FREE_BYTES) {
    warnings.push(
      `only ${gib(Math.max(...measured))} free where recordings go (under ${gib(LOW_RECORDINGS_FREE_BYTES)}): video fills that fast, so add a location on a larger disk`,
    )
  }
  const recordingVolumes = new Set(
    writable.map((l) => volumeKey(l.nodeId ?? null, l.capacity ?? null)).filter((k) => k !== null),
  )
  const backupsShare = locations.some((l) => {
    if (l.type !== BACKUPS_TYPE) return false
    const key = volumeKey(l.nodeId ?? null, l.capacity ?? null)
    return key !== null && recordingVolumes.has(key)
  })
  if (backupsShare) {
    warnings.push(
      'backups are on the same disk as the recordings: one disk failure or a full disk loses both, so point backups at another disk or machine',
    )
  }
  return warnings
}

const withWarnings = (detail: string, warnings: readonly string[]): string =>
  warnings.length === 0 ? detail : `${detail}. Warning: ${warnings.join('; ')}`

const storage: StepEvaluator = onHub((hub) => {
  if (!hub.locations.ok) return unknown(hub.locations.reason)
  const recordings = hub.locations.value.filter((l) => l.type === RECORDINGS_TYPE)
  if (recordings.length === 0) {
    return {
      status: 'missing',
      detail: 'no location holds recordings',
      focusAction: 'add-location',
    }
  }
  if (!recordings.some((l) => mayWriteToLocation(l))) {
    return {
      status: 'missing',
      detail: 'no recordings location accepts writes',
      focusAction: 'set-modes',
    }
  }
  const sharedVolumes = new Set(
    hub.locations.value
      .filter((l) => l.type !== RECORDINGS_TYPE)
      .map((l) => volumeKey(l.nodeId ?? null, l.capacity ?? null)),
  )
  const dedicated = recordings.filter((l) => {
    if (l.isSystem) return false
    const key = volumeKey(l.nodeId ?? null, l.capacity ?? null)
    return key === null || !sharedVolumes.has(key)
  })
  const warnings = storageWarnings(hub.locations.value)
  if (dedicated.length === 0) {
    return {
      status: 'suggested',
      detail: withWarnings(
        'recordings go to the default data folder of the install, or to a volume the other locations already use; add a location to put them on a dedicated disk',
        warnings,
      ),
      focusAction: 'add-location',
    }
  }
  const summary = `${recordings.length} recordings location(s), ${hub.locations.value.length} location(s) in all`
  // A warned disk is not "done": the operator is told what to change.
  if (warnings.length > 0) {
    return {
      status: 'suggested',
      detail: withWarnings(summary, warnings),
      focusAction: 'add-location',
    }
  }
  return { status: 'done', detail: summary }
})

const coreAddons: StepEvaluator = onHub((hub) => {
  const { groups, nextAction } = hub.coreAddons
  if (nextAction !== null) {
    const group = groups.find((g) => g.id === nextAction.group)
    const blocking = group !== undefined && group.status !== 'suggested'
    return {
      status: blocking ? 'missing' : 'suggested',
      detail: `${group?.title ?? nextAction.group}: ${nextAction.text}`,
      focusAction: 'read-core-addons',
    }
  }
  const unread = groups.find((g) => g.status === 'unknown')
  if (unread !== undefined) return unknown(unread.reason ?? `${unread.title} could not be read`)
  const optional = groups.filter((g) => g.status === 'suggested').map((g) => g.title)
  return {
    status: 'done',
    detail:
      optional.length === 0
        ? 'everything a working install needs is set up'
        : `everything required is set up; optional: ${optional.join(', ')}`,
  }
})

const cameras: StepEvaluator = onHub((hub) => {
  if (!hub.cameras.ok) return unknown(hub.cameras.reason)
  const count = hub.cameras.value.length
  if (count === 0) {
    return {
      status: 'missing',
      detail: 'no camera yet',
      focusAction: 'camera-providers',
    }
  }
  if (!hub.cameraSetup.ok) return unknown(hub.cameraSetup.reason)
  const recordingOff = hub.cameraSetup.value.filter((c) => c.recordingMode === 'off')
  const noStream = hub.cameraSetup.value.filter((c) => c.unassigned.length > 0)
  const named = (list: readonly CameraSetupFact[]): string => {
    const shown = list.slice(0, UNCOVERED_LIMIT).map((c) => `${c.name} (${c.id})`)
    const more = list.length > shown.length ? ` and ${list.length - shown.length} more` : ''
    return `${shown.join(', ')}${more}`
  }
  const gaps = [
    ...(noStream.length > 0
      ? [
          `main/sub stream not picked on ${named(noStream)} (${[...new Set(noStream.flatMap((c) => c.unassigned.map((p) => (p === 'high' ? 'main' : 'sub'))))].join(' and ')})`,
        ]
      : []),
    ...(recordingOff.length > 0 ? [`recording off on ${named(recordingOff)}`] : []),
  ]
  if (gaps.length > 0) {
    return {
      status: 'missing',
      detail: `${count} camera(s), not set up yet: ${gaps.join('; ')}`,
      focusAction: noStream.length > 0 ? 'set-streams' : 'set-recording',
    }
  }
  const unread = hub.cameraSetup.value.filter((c) => c.recordingMode === null)
  if (unread.length > 0) {
    return unknown(`the recording config of ${named(unread)} could not be read`)
  }
  return {
    status: 'done',
    detail: `${count} camera(s), each with its streams picked and recording on`,
  }
})

function capacityLine(node: NodeCapacity): string {
  const decode =
    node.decode === null
      ? 'decode not measured'
      : `decodes ${node.decode.maxStreams} stream(s) at ${node.decode.profile.width}x${node.decode.profile.height}@${node.decode.profile.fps} ${node.decode.profile.codec} (${node.decode.hardware ? 'hardware' : 'software'}, ${node.decode.decoder})`
  const detection =
    node.detection === null
      ? 'detection not measured'
      : `runs ${node.detection.maxSessions} detection session(s)`
  const limit =
    node.capacity === null
      ? 'capacity unknown until both are measured'
      : `carries ${capacityLabel(node.capacity)}, limited by ${node.limitedBy ?? 'neither'}`
  return `${decode}; ${detection}; ${limit}`
}

/** The benchmark of every node, one line each, with no node id (for a public report). */
export function benchmarkLines(nodes: readonly NodeCapacity[]): readonly string[] {
  return nodes
    .filter((n) => n.decode !== null || n.detection !== null)
    .map((n, i) => `node ${i + 1}: ${capacityLine(n)}`)
}

const detection: StepEvaluator = onHub((hub) => {
  if (!hub.capacity.ok) return unknown(hub.capacity.reason)
  const nodes = hub.capacity.value
  const unmeasured = nodes.filter((n) => !n.complete)
  if (nodes.length === 0 || unmeasured.length > 0) {
    return {
      status: 'missing',
      detail:
        nodes.length === 0
          ? 'the node benchmark has not run on any node: nothing is known about what this install carries'
          : `the node benchmark is incomplete on ${unmeasured.map((n) => n.nodeId).join(', ')} (it must measure both decoding and detection)`,
      focusAction: 'read-benchmark',
    }
  }
  const total = nodes.reduce((sum, n) => sum + (n.capacity ?? 0), 0)
  const plannedTotal = nodes.reduce((sum, n) => sum + plannedCameras(n.capacity ?? 0), 0)
  const held = hub.cameras.ok ? hub.cameras.value.length : null
  const lines = nodes.map((n) => `${n.nodeId} ${capacityLine(n)}`).join(' | ')
  if (held !== null && held > plannedTotal) {
    return {
      status: 'missing',
      detail: `measured capacity is ${capacityLabelOf(
        nodes.reduce((sum, n) => sum + plannedCameras(n.capacity ?? 0), 0),
        total,
      )} and the install holds ${held}: ${lines}`,
      focusAction: 'read-pipeline',
    }
  }
  return { status: 'done', detail: `measured: ${lines}` }
})

const remoteAccess: StepEvaluator = onHub((hub, facts) => {
  const endpoint = hub.publicEndpoint
  const access = hub.remoteAccess
  if (remoteReachable(endpoint, access)) {
    return {
      status: 'done',
      detail:
        access.ok && access.value.connected
          ? 'a public endpoint is set and connected'
          : 'a public https endpoint is set',
    }
  }
  const noAddon = remoteAccessAbsent(access)
  if (!endpoint.ok || (!access.ok && !noAddon)) {
    return unknown([failed(endpoint), failed(access)].filter(Boolean).join('; '))
  }
  if (facts.remoteAccess === false) {
    return { status: 'not-needed', detail: 'the hub is used at home only' }
  }
  // A hub that works on the LAN is a working hub: an address for outside is offered, not owed.
  return {
    status: facts.remoteAccess === true ? 'missing' : 'suggested',
    detail: `the hub is reachable on the local network only; no public https endpoint (a LAN, private or plain-http address is not one) and no connected remote access${noAddon ? `; ${NO_REMOTE_ACCESS_ADDON_WORDS}` : ''}`,
    focusAction: 'read-remote-access',
  }
})

const ruleKind = (rule: RuleFact): NcRuleKind =>
  ruleKindOf({ delivery: rule.delivery, conditions: rule.conditions })

const notifications: StepEvaluator = onHub((hub) => {
  if (!hub.targets.ok) return unknown(hub.targets.reason)
  const enabled = hub.targets.value.filter((t) => t.enabled).length
  if (enabled === 0) {
    return {
      status: 'missing',
      detail: 'no enabled notification target',
      focusAction: 'read-targets',
    }
  }
  if (!hub.rules.ok) return unknown(hub.rules.reason)
  const live = hub.rules.value.filter((r) => r.enabled)
  if (!live.some((r) => ADMIN_ALERT_KINDS.includes(ruleKind(r)))) {
    return {
      status: 'missing',
      detail: `${enabled} target(s), but no rule tells the administrator when something breaks (a node offline, a disk full)`,
      focusAction: 'draft-rule',
    }
  }
  if (!hub.cameras.ok) return unknown(hub.cameras.reason)
  const detectionRules = live.filter((r) => ruleKind(r) === 'detection')
  const coversAll = detectionRules.some((r) => r.devices === null)
  const covered = new Set(detectionRules.flatMap((r) => r.devices ?? []))
  const uncovered = coversAll ? [] : hub.cameras.value.filter((c) => !covered.has(c.id))
  if (uncovered.length === 0) {
    return {
      status: 'done',
      detail: `${enabled} target(s); administrator alerts and every camera are covered by a rule`,
    }
  }
  const shown = uncovered.slice(0, UNCOVERED_LIMIT).map((c) => `${c.name} (${c.id})`)
  const more = uncovered.length > shown.length ? ` and ${uncovered.length - shown.length} more` : ''
  return {
    status: 'missing',
    detail: `${uncovered.length} camera(s) without a detection rule: ${shown.join(', ')}${more}`,
    focusAction: 'draft-rule',
  }
})

const backups: StepEvaluator = onHub((hub) => {
  if (!hub.backups.ok) return unknown(hub.backups.reason)
  const active = hub.backups.value.filter((d) => d.enabled && d.scheduled)
  if (active.length === 0) {
    return {
      status: 'missing',
      detail: 'no enabled destination with a schedule',
    }
  }
  const last = Math.max(0, ...active.map((d) => d.lastSuccessAt ?? 0))
  return {
    status: 'done',
    detail: `${active.length} scheduled destination(s); ${last > 0 ? `last success ${new Date(last).toISOString()}` : 'no successful backup yet'}`,
  }
})

function versionsLine(probe: VersionProbe): string {
  return [
    `server ${probe.server.state}`,
    probe.addons.state === 'behind' && 'count' in probe.addons
      ? `${probe.addons.count} addon update(s)`
      : `addons ${probe.addons.state}`,
    `cli ${probe.cli.state}`,
  ].join('; ')
}

const keepCurrent: StepEvaluator = onHub((hub) => {
  const probe = hub.versions
  if (probe === null) return unknown('versions could not be probed')
  const states = [probe.server, probe.addons, probe.cli]
  if (probe.wrapper != null) {
    return {
      status: 'suggested',
      detail: `a ${wrapperNoun(probe.wrapper.kind)} update is available (${probe.wrapper.from ?? '?'} → ${probe.wrapper.to ?? '?'}): the closure update does not replace it, recreate the container or update the app; ${versionsLine(probe)}`,
      focusAction: 'updates',
    }
  }
  if (states.some((v) => v.state === 'behind')) {
    return {
      status: 'suggested',
      detail: `updates are available: ${versionsLine(probe)}`,
      focusAction: 'updates',
    }
  }
  const unread = states.flatMap((v) => ('reason' in v ? [v.reason] : []))
  if (unread.length > 0) return unknown(unread.join('; '))
  return {
    status: 'done',
    detail: `${versionsLine(probe)}; calibrate a camera whenever its view changes`,
  }
})

/** Keyed by the step ids of the manifest. The order is the manifest's, not this object's. */
export const STEP_EVALUATORS: Readonly<Record<string, StepEvaluator>> = {
  feasibility,
  install,
  'first-login': firstLogin,
  agents,
  storage,
  'core-addons': coreAddons,
  cameras,
  detection,
  'remote-access': remoteAccess,
  notifications,
  backups,
  'keep-current': keepCurrent,
}
