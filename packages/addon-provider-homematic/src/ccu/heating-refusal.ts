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
