/**
 * The API half of the device-gate guard: a method ordinary people may call, whose answer or whose
 * row belongs to a camera, states how the camera's access is applied (D1274).
 *
 * One of these must hold:
 *
 * - the input must name the device, so the matcher judges it (`METHOD_DEVICE_SELECTORS`), or the
 *   method is one that must name its devices (`DEVICES_MUST_BE_NAMED_METHODS`);
 * - the hub cuts the answer to the caller's cameras (`CAMERA_CUT_METHODS`);
 * - the provider judges its rows for the caller the hub stamped (`caller: 'required'`; in the
 *   galleries, the exports and the training review set, whose rows are named by id, with
 *   `callerReach`);
 * - it is on the reviewed list, with the reason.
 */
import { toJSONSchema, type ZodType } from 'zod'
import { CAMERA_CUT_METHODS } from '../../server/backend/src/api/trpc/gallery-row-projection.js'
import { DEVICES_MUST_BE_NAMED_METHODS } from '../../packages/system/src/auth/scope-access.js'
import { METHOD_ACCESS_MAP } from '../../packages/types/src/generated/method-access-map.js'
import { METHOD_DEVICE_SELECTORS } from '../../packages/types/src/generated/method-device-selectors.js'
import { ALL_CAPABILITY_DEFINITIONS } from '../../packages/types/src/index.js'

/** Capabilities whose rows belong to a camera and are named by id: every method is judged. */
export const ROW_CAPABILITIES: ReadonlySet<string> = new Set([
  'faceGallery',
  'plateGallery',
  'recordingExport',
])

/** The feature whose reads answer with the review set: frames and boxes of every camera, by id. */
export const ROW_READS_FEATURE = 'analytics.retrain'

const COUNTS = 'counts of the review set per camera, no frame, box or track'

const OWN_CALLS =
  'made of the caller’s own calls of other capability methods (home-reads.ts), each judged for them'

const NAME = 'names a person or a vehicle, not the row of a camera'

/** `<capability>.<method>` -> why it states none of the above. */
export const REVIEWED_METHODS: Readonly<Record<string, string>> = {
  'deviceManager.listAll': 'the device directory, projected to the caller’s devices by the hub',
  'faceGallery.createIdentity': NAME,
  'faceGallery.renameIdentity': NAME,
  'faceGallery.deleteIdentity': NAME,
  'plateGallery.createVehicle': NAME,
  'plateGallery.renameVehicle': NAME,
  'plateGallery.deleteVehicle': NAME,
  'homeChange.power': OWN_CALLS,
  'homeChange.cover': OWN_CALLS,
  'homeChange.temperature': OWN_CALLS,
  'homeChange.run': OWN_CALLS,
  'homeRead.devices': OWN_CALLS,
  'homeRead.active': OWN_CALLS,
  'homeRead.batteries': OWN_CALLS,
  'homeRead.events': OWN_CALLS,
  'homeRead.camera': OWN_CALLS,
  'homeRead.weather': OWN_CALLS,
  'homeRead.calendar': OWN_CALLS,
  'homeRead.energy': OWN_CALLS,
  'pipelineAnalytics.getDiscardReport': COUNTS,
  'pipelineAnalytics.listDiscardLabelQueue':
    'the administrators’ labelling queue: unlabelled discards of the review set',
  'pipelineAnalytics.getRetrainCorpusKpi': COUNTS,
  'pipelineAnalytics.listRetrainCollections': 'names and sizes of the collections, no camera',
  'pipelineAnalytics.listRetrainAssistProfiles': 'the vision models an administrator set up',
}

export interface MethodFacts {
  /** `<capability>.<method>`, as on the API. */
  readonly path: string
  /** Every method of the capability is judged, not only the ones whose answer names a device. */
  readonly rowCapability: boolean
  /** Whether the answer names a device; `null` when the schema cannot be read. */
  readonly answersDevices: boolean | null
  readonly namesDevice: boolean
  readonly mustNameDevices: boolean
  readonly cut: boolean
  readonly caller: boolean
  readonly callerReach: boolean
}

/** Whether a method states how the access to its cameras is applied. */
function states(m: MethodFacts): boolean {
  if (m.namesDevice || m.mustNameDevices || m.cut) return true
  return m.rowCapability ? m.callerReach : m.caller
}

/** The findings over the methods ordinary people may call; empty when each one states it. */
export function judgeMethods(
  methods: readonly MethodFacts[],
  reviewed: Readonly<Record<string, string>> = REVIEWED_METHODS,
): string[] {
  const out: string[] = []
  for (const m of methods) {
    const listed = reviewed[m.path] !== undefined
    if (!m.rowCapability && m.answersDevices === false) {
      if (listed) out.push(`${m.path}: answers no device now, remove it from the reviewed list`)
      continue
    }
    if (states(m)) {
      if (listed) out.push(`${m.path}: judged now, remove it from the reviewed list`)
      continue
    }
    if (listed) continue
    out.push(
      m.answersDevices === null
        ? `${m.path}: the answer cannot be read here, state how a camera's access is applied`
        : `${m.path}: rows of cameras, and nothing states how a camera's access is applied`,
    )
  }
  const known = new Set(methods.map((m) => m.path))
  for (const path of Object.keys(reviewed)) {
    if (!known.has(path)) out.push(`${path}: on the reviewed list, but no such method exists`)
  }
  return out
}

/** Whether a schema mentions a device id; `null` when it cannot be described. */
export function namesADevice(schema: ZodType): boolean | null {
  try {
    const text = JSON.stringify(toJSONSchema(schema, { unrepresentable: 'any' }))
    return /"(?:\w*[dD]eviceIds?|cameraIds?)"/.test(text)
  } catch {
    return null
  }
}

const camel = (name: string): string =>
  name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())

/** The facts of every method that is not for administrators. */
export function methodsOfTree(): MethodFacts[] {
  const access = new Map(Object.entries(METHOD_ACCESS_MAP))
  const selectors = new Map(Object.entries(METHOD_DEVICE_SELECTORS))
  return ALL_CAPABILITY_DEFINITIONS.flatMap((definition) => {
    const capability = camel(definition.name)
    return Object.entries(definition.methods).flatMap(([name, method]): MethodFacts[] => {
      const path = `${capability}.${name}`
      const meta = access.get(path)
      if (meta === undefined || meta.role === 'admin') return []
      return [
        {
          path,
          rowCapability:
            ROW_CAPABILITIES.has(capability) ||
            (meta.featureId === ROW_READS_FEATURE && meta.access === 'view'),
          answersDevices: namesADevice(method.output),
          namesDevice: (selectors.get(path) ?? []).some((s) => s.optional !== true),
          mustNameDevices: DEVICES_MUST_BE_NAMED_METHODS.has(path),
          cut: CAMERA_CUT_METHODS.has(path),
          caller: method.caller === 'required',
          callerReach: method.callerReach !== undefined,
        },
      ]
    })
  })
}
