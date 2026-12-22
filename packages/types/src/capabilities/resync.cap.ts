import {
  method,
  optionalMethod,
  type CapabilityDefinition,
  type InferProvider,
} from './capability-definition.js'
import { z } from 'zod'
import { DeviceType } from '../device/device-type.js'
import { DeviceFormsSchema } from '../device/device-forms.js'
import { ResyncResultSchema } from './device-adoption.cap.js'
import { SetDeviceFormResultSchema } from './device-manager.cap.js'

/** The forms of one device (planning#1459). */
export const GetDeviceFormsInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
})

/** Change the form of one device; `dryRun` judges it and changes nothing. */
export const SetDeviceFormInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  /** The form to take: an accessory `childKey` a form lists, or `container`. */
  key: z.string().min(1),
  dryRun: z.boolean(),
})

/**
 * resync — a device whose derived spec can be re-aligned on demand with its
 * upstream source (#459, Q6). Registered by the containers an integration
 * adopted; `DeviceFeature.Resyncable` (the generic Re-sync button) is derived
 * from it being bound with `resync` implemented.
 *
 * The work itself stays where it is: the owning addon's `device-adoption`
 * provider, reached through `deviceManager.adoptionResync` (which also owns
 * the "resync from zero" child purge). A provider answers this method by
 * asking for exactly that — see `resyncThroughAdoption`.
 */
export const ResyncDeviceInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  /** "Resync from zero": purge the accessory children before re-deriving. */
  resetToSource: z.boolean().optional(),
})

export const resyncCapability = {
  name: 'resync',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  // The parent an integration adopted: a container, an Unraid / UniFi instance
  // (a workload), an Ecowitt console retyped as a weather station — and the type a
  // container becomes once it folds the child it wraps (planning#1204, #1459): a
  // folded device keeps its re-sync and its forms.
  deviceTypes: [
    DeviceType.Container,
    DeviceType.Workload,
    DeviceType.WeatherStation,
    DeviceType.Lock,
    DeviceType.Cover,
    DeviceType.Fan,
    DeviceType.Light,
    DeviceType.Switch,
    DeviceType.Climate,
    DeviceType.Valve,
    DeviceType.Siren,
  ],
  methods: {
    /** Re-align a device with its upstream source. */
    resync: method(ResyncDeviceInputSchema, ResyncResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      notOperatorFacing:
        'device adoption — re-aligning a device with its source is an onboarding step, not an automation action',
    }),
    /**
     * The forms this device can take: what its provider lists, the one its own
     * rule picks, the one it is in, and the operator's choice. A provider that
     * lists no forms does not implement it.
     */
    getForms: optionalMethod(GetDeviceFormsInputSchema, DeviceFormsSchema.nullable(), {
      kind: 'query',
      auth: 'admin',
      notOperatorFacing:
        'device adoption — the form of a device is an onboarding choice, not an automation action',
    }),
    /** Take another form: judged first with `dryRun`, then applied through the container fold. */
    setForm: optionalMethod(SetDeviceFormInputSchema, SetDeviceFormResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      notOperatorFacing:
        'device adoption — the form of a device is an onboarding choice, not an automation action',
    }),
  },
  vocabulary: { noun: 'Re-sync', order: 3245 },
} as const satisfies CapabilityDefinition

export type IResyncProvider = InferProvider<typeof resyncCapability>
