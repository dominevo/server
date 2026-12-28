/**
 * What the fleet says about the devices at the other end of a device's links:
 * their names as every other device list shows them, and which of them the link
 * dialog offers on each side.
 */
import {
  deviceTypeMetaOf,
  resolveDeviceLabel,
  useDeviceNameIndex,
  useDeviceNameNouns,
  useUiText,
} from '@dominevo/ui-library'
import { AUDIO_ANALYSIS_CAP } from '../../../../pages/build/automation/audio-match-model'
import { EVENT_EMITTER_CAP } from '../../../../pages/build/automation/fired-model'
import {
  type AssignmentCandidate,
  type CandidateDevice,
  candidateDetail,
  candidateFacts,
} from '../assignments/assignment-candidates'
import { useCapIndex } from '../assignments/use-cap-index'
import { useCommandableDevices } from '../assignments/use-commandable-devices'
import { useDevicesWithCaps } from '../assignments/use-devices-with-caps'
import { useCandidateDevices } from '../assignments/use-source-candidates'
import type { Known } from '../known'
import { MOTION_CAP, sourceKindsOf, type TriggerSourceKind } from './linked-triggers-model'
import type { LinkSide } from './link-sides'
import { STATE_CAPS } from './state-origin-model'

/**
 * What a source device may carry: events it fires, motion it reports, or audio analysis
 * active on a camera (which is what lets it be a "sound" source). A camera needs none
 * of them to be a detection source.
 */
export const SOURCE_CAPS: readonly string[] = [EVENT_EMITTER_CAP, MOTION_CAP, AUDIO_ANALYSIS_CAP]

export interface LinkDevicesInput {
  readonly deviceId: number
  /** The section whose dialog is open; null while none is. */
  readonly dialog: LinkSide | null
  /** A section lists links: their devices need names. */
  readonly listed: boolean
}

export interface LinkDevices {
  readonly fleet: Known<readonly CandidateDevice[]>
  readonly find: (deviceId: number) => CandidateDevice | undefined
  readonly labelOf: (device: CandidateDevice) => string
  /** Every kind of source a device is; empty while unanswered. */
  readonly kindsOf: (deviceId: number) => readonly TriggerSourceKind[]
  /**
   * The devices the open dialog offers, without this device and the ones already linked. A
   * device with a two-state reading may start several links: a door opens one, and closes one.
   */
  readonly candidatesFor: (
    side: LinkSide,
    linked: ReadonlySet<number>,
  ) => Known<readonly AssignmentCandidate[]>
}

export function useLinkDevices({ deviceId, dialog, listed }: LinkDevicesInput): LinkDevices {
  const uiText = useUiText()
  const nameIndex = useDeviceNameIndex()
  const nameNouns = useDeviceNameNouns()
  const fleet = useCandidateDevices(dialog !== null || listed)
  const sourceCaps = useCapIndex(SOURCE_CAPS, dialog === 'target')
  // Which reading a device has is asked once it is picked; here, only whether it has one.
  const twoState = useDevicesWithCaps(STATE_CAPS, dialog === 'target')
  const commandable = useCommandableDevices(dialog === 'source')
  const byId = new Map<number, CandidateDevice>(
    fleet.kind === 'known' ? fleet.value.map((d) => [d.id, d]) : [],
  )
  /** The common device label (parent, noun), as every other device list shows it. */
  const labelOf = (d: CandidateDevice): string =>
    resolveDeviceLabel(
      {
        id: d.id,
        name: d.name,
        type: d.type,
        stableId: d.stableId,
        role: d.role ?? null,
        parentDeviceId: d.parentDeviceId ?? null,
        location: d.location,
        primaryChildEntityId: d.primaryChildEntityId ?? null,
        primaryChildPreference: d.primaryChildPreference ?? null,
      },
      'compact',
      nameIndex,
      nameNouns,
    )
  const capsOf = (id: number): readonly string[] =>
    sourceCaps.kind === 'known' ? (sourceCaps.value.get(id) ?? []) : []

  const kindsOf = (id: number): readonly TriggerSourceKind[] =>
    sourceKindsOf(
      byId.get(id)?.type ?? null,
      capsOf(id),
      twoState.kind === 'known' && twoState.value.has(id),
    )

  const candidatesFor = (
    side: LinkSide,
    linked: ReadonlySet<number>,
  ): Known<readonly AssignmentCandidate[]> => {
    if (fleet.kind !== 'known') return fleet
    const index = side === 'target' ? sourceCaps : commandable
    if (index.kind !== 'known') return index
    if (side === 'target' && twoState.kind !== 'known') return twoState
    const free = (d: CandidateDevice): boolean =>
      !linked.has(d.id) || (side === 'target' && kindsOf(d.id).includes('state'))
    const offers = (d: CandidateDevice): boolean =>
      side === 'target'
        ? kindsOf(d.id).length > 0
        : commandable.kind === 'known' && commandable.value.has(d.id)
    return {
      kind: 'known',
      value: fleet.value
        .filter((d) => d.id !== deviceId && free(d) && offers(d))
        .map((d) => ({
          deviceId: d.id,
          ref: { addonId: d.addonId, stableId: d.stableId },
          name: labelOf(d),
          detail: candidateDetail(d.integration, d.location),
          meta: deviceTypeMetaOf(d.type, uiText).label,
          ...candidateFacts(d),
          caps: capsOf(d.id),
          value: null,
        })),
    }
  }

  return {
    fleet,
    find: (id) => byId.get(id),
    labelOf,
    kindsOf,
    candidatesFor,
  }
}
