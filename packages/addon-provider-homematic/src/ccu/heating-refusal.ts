import type {
  CandidateRefusal,
  GroupCandidate,
  HeatingGroup,
  HeatingOverview,
} from './ccu-schemas.js'

export type RefusalKey =
  | 'heating.refusedOtherGroup'
  | 'heating.refusedWallThermostat'
  | 'heating.refusedInterface'

export interface RefusalText {
  readonly key: RefusalKey
  readonly params: Record<string, string>
}

/** The catalog entry that words a refusal; exhaustive, so a new kind cannot ship without a string. */
export function refusalText(reason: CandidateRefusal): RefusalText {
  switch (reason.kind) {
    case 'member-of-other-group':
      return { key: 'heating.refusedOtherGroup', params: { group: reason.groupName } }
    case 'group-has-wall-thermostat':
      return { key: 'heating.refusedWallThermostat', params: {} }
    case 'interface-mismatch':
      return { key: 'heating.refusedInterface', params: {} }
  }
}

/** The candidates the editor offers: the edited group's own list, or the list of the chosen type for a new group. */
export function candidatesForEditor(
  overview: HeatingOverview,
  group: HeatingGroup | null,
  type: string,
): readonly GroupCandidate[] {
  if (group !== null) {
    return overview.groupCandidates.find((entry) => entry.groupId === group.id)?.candidates ?? []
  }
  return overview.newGroupCandidates.find((entry) => entry.type === type)?.candidates ?? []
}

const REFUSAL_PREFIX = 'heating-member-refused'

/** The stable code a refused write carries in its message; the cap boundary carries only a message. */
export function refusalCode(address: string, refusal: CandidateRefusal): string {
  const group = refusal.kind === 'member-of-other-group' ? refusal.groupName : ''
  const id = refusal.kind === 'member-of-other-group' ? String(refusal.groupId) : ''
  return [REFUSAL_PREFIX, refusal.kind, address, id, group].join('|')
}

export interface ParsedRefusal {
  readonly address: string
  readonly refusal: CandidateRefusal
}

/** Read a refusal back out of an error message; `null` when the message is anything else. */
export function parseRefusalCode(message: string): ParsedRefusal | null {
  const start = message.indexOf(`${REFUSAL_PREFIX}|`)
  if (start === -1) return null
  const [, kind, address, id, ...name] = message.slice(start).split('|')
  if (address === undefined) return null
  if (kind === 'group-has-wall-thermostat' || kind === 'interface-mismatch') {
    return { address, refusal: { kind } }
  }
  if (kind === 'member-of-other-group' && id !== undefined && Number.isFinite(Number(id))) {
    return {
      address,
      refusal: { kind, groupId: Number(id), groupName: name.join('|') },
    }
  }
  return null
}

/** True when `candidate` is an HmIP wall thermostat that a second one cannot join: another is already selected. */
export function wallBlocked(
  candidates: readonly GroupCandidate[],
  selected: readonly string[],
  candidate: GroupCandidate,
): boolean {
  if (!candidate.wallThermostat || selected.includes(candidate.address)) return false
  return candidates.some((c) => c.wallThermostat && selected.includes(c.address))
}

/** Why a candidate cannot be ticked right now, or `null`: its static refusal, else the wall rule against the selection. */
export function candidateRefusal(
  candidates: readonly GroupCandidate[],
  selected: readonly string[],
  candidate: GroupCandidate,
): CandidateRefusal | null {
  if (!candidate.assignable) return candidate.reason
  return wallBlocked(candidates, selected, candidate) ? { kind: 'group-has-wall-thermostat' } : null
}

/** The operator wording of a failed write: a refusal code is translated, anything else stays as it is. */
export function failureText(
  message: string,
  t: (key: RefusalKey, params: Record<string, string>) => string,
): string {
  const parsed = parseRefusalCode(message)
  if (parsed === null) return message
  const text = refusalText(parsed.refusal)
  return t(text.key, text.params)
}
