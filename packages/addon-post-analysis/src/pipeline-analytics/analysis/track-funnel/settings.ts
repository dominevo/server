/**
 * The vocabulary of the funnel: which setting governs which loss point
 * (D391 refusal reasons, the D409 gate verdict reasons), and where each one is
 * RECORDED. A reason that is only logged is `recorded: false` — the funnel
 * says so instead of reading silence as "never happened".
 */

/** The slice of a derived settings contribution the funnel reads (`ConfigUISchemaWithValues` satisfies it). */
export interface SettingsContribution {
  readonly sections: readonly {
    readonly fields?: readonly {
      readonly key: string
      readonly value?: unknown
      readonly default?: unknown
    }[]
  }[]
}

export type MacroClass = 'Person' | 'Animal' | 'Vehicle'

const ANIMALS: ReadonlySet<string> = new Set([
  'animal',
  'dog',
  'cat',
  'bird',
  'horse',
  'sheep',
  'cow',
  'bear',
  'fox',
])
const VEHICLES: ReadonlySet<string> = new Set([
  'vehicle',
  'car',
  'truck',
  'bus',
  'motorcycle',
  'bicycle',
  'van',
  'boat',
])

/** The per-class setting suffix a detector class falls under, or `null` when it has none. */
export function macroClassOf(className: string): MacroClass | null {
  if (className === 'person') return 'Person'
  if (ANIMALS.has(className)) return 'Animal'
  if (VEHICLES.has(className)) return 'Vehicle'
  return null
}

/** `minScore` + the class, or all three when the class has no family. */
function perClass(prefix: string, macro: MacroClass | null): string[] {
  return macro === null
    ? [`${prefix}Person`, `${prefix}Animal`, `${prefix}Vehicle`]
    : [`${prefix}${macro}`]
}

/** A reason the confirmation gate recorded on a birth decision (D409/D922/D925). */
export function gateReasonSettings(reason: string): string[] {
  switch (reason) {
    case 'scored-below-threshold':
    case 'below-detector-floor':
      return ['confirmationGateMinConfidence']
    case 'incompatible-class':
      return ['classGating', 'classVotingEnabled', 'confirmationGateMinConfidence']
    case 'no-detection':
      return ['confirmationGateMinConfidence', 'confirmationGateMinCropPx']
    case 'session-device-unavailable':
      return ['pipelineNodeId', 'detectionStreamProfile']
    case 'no-crop':
    case 'timeout':
    case 'below-min-crop':
    case 'redetect-error':
      return [
        'confirmationGateTimeoutMs',
        'confirmationGateMaxDeferralMs',
        'confirmationGateMaxAttempts',
        'confirmationGateMinCropPx',
      ]
    default:
      return ['confirmationGateEnabled', 'confirmationGateMinConfidence']
  }
}

/** What a gate reason means, for a reader who has not memorised the ledger. */
export function gateReasonMeaning(reason: string): string {
  switch (reason) {
    case 'scored-below-threshold':
      return 'the native crop was re-detected but the best class-compatible score was under the gate bar'
    case 'below-detector-floor':
      return "the re-detection found a box the detector's own per-class floor refused"
    case 'incompatible-class':
      return 'the crop re-detected as a different class than the candidate'
    case 'no-detection':
      return 'the crop re-detected nothing: a phantom candidate (shadow, reflection, noise)'
    case 'session-device-unavailable':
      return "the session's inference device could not re-judge the crop; the birth was deferred"
    case 'no-crop':
      return 'no native crop was available; the birth was deferred until the deferral ran out'
    case 'timeout':
      return 'the gate did not answer in time; the birth was deferred until the deferral ran out'
    case 'below-min-crop':
      return 'the subject box was too small to confirm; deferred until the deferral ran out'
    default:
      return 'recorded by the confirmation gate'
  }
}

export interface PreGateCause {
  readonly reason: string
  readonly meaning: string
  readonly settings: string[]
}

/**
 * The refusals that happen BEFORE a birth candidate exists (D391 table). None of
 * them is stored: each is a sampled log line in an in-memory ring (~25 minutes).
 */
export function preGateCauses(macro: MacroClass | null): PreGateCause[] {
  return [
    {
      reason: 'score-floor',
      meaning: 'the detection score is under the per-class spawn floor',
      settings: ['perClassMinScoreEnabled', ...perClass('minScore', macro)],
    },
    {
      reason: 'area-floor',
      meaning: 'the box is smaller than the far-field spawn area floor',
      settings: ['minSpawnAreaEnabled', ...perClass('minSpawnAreaFrac', macro)],
    },
    {
      reason: 'zone-filtered',
      meaning: 'a detection-stage zone rule excluded the box',
      settings: ['zones'],
    },
    {
      reason: 'stationary-hold / parked',
      meaning:
        'the box is a parked object (D683, the parked-object registry): a still subject is not a track',
      settings: ['stationarySuppressionEnabled', 'stationaryThresholdSec'],
    },
    {
      reason: 'dedup-iou / animal-over-person',
      meaning: 'the box overlaps a live compatible track, or an animal box sits over a person',
      settings: ['dedupEnabled', 'dedupSpawnIou', 'personAnimalDedup', 'animalOverPersonMaxScore'],
    },
    {
      reason: 'unconfirmed-spawn-lost',
      meaning: 'a spawn died before reaching minHits: it emitted nothing',
      settings: ['minHits', 'minTrackAgeMs'],
    },
    {
      reason: 'shed / dropped (inference backlog)',
      meaning: 'frames were shed because inference could not keep up with the configured fps',
      settings: ['detectionFps', 'detectionStreamProfile', 'pipelineNodeId'],
    },
    {
      reason: 'session not running (on-motion detach)',
      meaning:
        'detection runs only while motion holds a session open; motion that ends first yields no frames',
      settings: [
        'detectionMode',
        'motionSources',
        'motionFps',
        'motionCooldownMs',
        'maxSessionHoldMs',
        'onboardMotionDrivesAnalyzer',
      ],
    },
  ]
}

export interface CameraSettings {
  readonly values: ReadonlyMap<string, unknown>
  /** Why part of the settings could not be read; `null` when both reads answered. */
  readonly unreadable: string | null
}

/** The two derived settings contributions of a camera: the analytics' and the orchestrator's. */
export interface SettingsContributionPorts {
  readonly analytics: (deviceId: number) => Promise<SettingsContribution | null>
  readonly orchestrator: (deviceId: number) => Promise<SettingsContribution | null>
}

const SOURCES = ['analytics', 'orchestrator'] as const

/** The camera's effective pipeline settings: the two derived contributions, key to value (or default). */
export async function readCameraSettings(
  ports: SettingsContributionPorts,
  deviceId: number,
): Promise<CameraSettings> {
  const values = new Map<string, unknown>()
  const failures: string[] = []
  for (const source of SOURCES) {
    try {
      const doc = await ports[source](deviceId)
      for (const section of doc?.sections ?? []) {
        for (const f of section.fields ?? []) {
          values.set(f.key, f.value ?? f.default)
        }
      }
    } catch (err) {
      failures.push(`${source} settings: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { values, unreadable: failures.length === 0 ? null : failures.join('; ') }
}

export interface SettingReading {
  readonly key: string
  /** `null` when the setting could not be read (never a guessed default). */
  readonly value: string | number | boolean | null
  readonly read: boolean
}

function brief(value: unknown): string | number | boolean | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) return `${value.length} item(s): ${JSON.stringify(value).slice(0, 80)}`
  return JSON.stringify(value).slice(0, 80)
}

/** The current value of each named setting on the camera, `read: false` when the camera did not report it. */
export function describeSettings(
  settings: CameraSettings,
  keys: readonly string[],
): SettingReading[] {
  return keys.map((key) => {
    const value = brief(settings.values.get(key))
    return { key, value, read: settings.values.has(key) }
  })
}
