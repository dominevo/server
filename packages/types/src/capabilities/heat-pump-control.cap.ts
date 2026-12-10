import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
/**
 * Heat pump settable surface (D1152): one typed method per parameter, never a
 * generic `set(key, value)`. The values a mode takes and the limits of a number
 * are the ones `heat-pump-status` carries (`allowed`, `min`, `max`, `step`),
 * read from the gateway; a provider refuses a value outside them. The state is
 * `heat-pump-status` — this cap has none.
 */

const deviceId = z.number().int().nonnegative()
const circuitId = z.string().min(1)
const mode = z.string().min(1)
const temp = z.number().finite()

/**
 * The circuit a per-circuit step acts on, offered from the circuits
 * `heat-pump-status` reports for the same device (D1050). Mode values differ
 * per circuit and per gateway (`allowed` on each circuit), so a mode is
 * offered as text and the provider refuses a value the circuit does not take.
 */
const HEATING_CIRCUIT = {
  key: 'circuitId',
  label: 'Circuit',
  offer: {
    kind: 'dynamic',
    from: 'status',
    cap: 'heat-pump-status',
    field: 'circuits',
    valueKey: 'id',
    labelKey: 'label',
    where: { key: 'kind', equals: 'heating' },
  },
} as const
const HOT_WATER_CIRCUIT = {
  ...HEATING_CIRCUIT,
  label: 'Hot water circuit',
  offer: { ...HEATING_CIRCUIT.offer, where: { key: 'kind', equals: 'dhw' } },
} as const
const MODE_ARG = { key: 'mode', label: 'Mode', offer: { kind: 'text' } } as const
const LEVEL_ARG = { key: 'level', label: 'Level', offer: { kind: 'text' } } as const
const TEMP_ARG = {
  key: 'temp',
  label: 'Temperature',
  offer: { kind: 'number', step: 0.5, unit: '°C' },
} as const
const MINUTES_ARG = {
  key: 'minutes',
  label: 'Minutes',
  offer: { kind: 'number', min: 1, step: 1, unit: 'min' },
} as const

export const heatPumpControlCapability = {
  name: 'heat-pump-control',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.HeatPump],
  methods: {
    // System modes — each independent, each with its real values.
    /** off / auto / on. */
    setSilentMode: method(z.object({ deviceId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.silent',
          label: 'Set silent mode',
          phrase: 'Set silent mode of {device} to {mode}',
          icon: 'volume-x',
          openArgs: [
            {
              key: 'mode',
              label: 'Silent mode',
              offer: {
                kind: 'enum',
                values: [
                  { value: 'off', label: 'Off' },
                  { value: 'auto', label: 'Auto' },
                  { value: 'on', label: 'On' },
                ],
              },
            },
          ],
        },
      ],
    }),
    /** off / on. */
    setAwayMode: method(z.object({ deviceId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.away',
          label: 'Set away mode',
          phrase: 'Set away mode of {device} to {mode}',
          icon: 'plane',
          openArgs: [
            {
              key: 'mode',
              label: 'Away mode',
              offer: {
                kind: 'enum',
                values: [
                  { value: 'off', label: 'Off' },
                  { value: 'on', label: 'On' },
                ],
              },
            },
          ],
        },
      ],
    }),
    /** off / manual / auto. */
    setAdditionalHeaterMode: method(z.object({ deviceId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.additionalHeater',
          label: 'Set additional heater',
          phrase: 'Set the additional heater of {device} to {mode}',
          icon: 'flame',
          openArgs: [
            {
              key: 'mode',
              label: 'Additional heater',
              offer: {
                kind: 'enum',
                values: [
                  { value: 'off', label: 'Off' },
                  { value: 'manual', label: 'Manual' },
                  { value: 'auto', label: 'Auto' },
                ],
              },
            },
          ],
        },
      ],
    }),
    /** off / hm1 .. hm8 (the programmes the gateway lists). */
    setHolidayMode: method(z.object({ deviceId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.holiday',
          label: 'Set holiday mode',
          phrase: 'Set holiday mode of {device} to {mode}',
          icon: 'tree-palm',
          openArgs: [
            {
              key: 'mode',
              label: 'Holiday programme',
              offer: {
                kind: 'enum',
                values: [
                  { value: 'off', label: 'Off' },
                  { value: 'hm1', label: 'Programme 1' },
                  { value: 'hm2', label: 'Programme 2' },
                  { value: 'hm3', label: 'Programme 3' },
                  { value: 'hm4', label: 'Programme 4' },
                  { value: 'hm5', label: 'Programme 5' },
                  { value: 'hm6', label: 'Programme 6' },
                  { value: 'hm7', label: 'Programme 7' },
                  { value: 'hm8', label: 'Programme 8' },
                ],
              },
            },
          ],
        },
      ],
    }),
    // Per circuit.
    /** Set the operation mode of a heating circuit. */
    setCircuitOperationMode: method(z.object({ deviceId, circuitId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitOperationMode',
          label: 'Set circuit operation mode',
          phrase: 'Set {circuitId} of {device} to {mode}',
          icon: 'thermometer',
          openArgs: [HEATING_CIRCUIT, MODE_ARG],
        },
      ],
    }),
    /** Set a circuit to heating or cooling. */
    setCircuitHeatCoolMode: method(z.object({ deviceId, circuitId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitHeatCoolMode',
          label: 'Set circuit heat / cool',
          phrase: 'Set {circuitId} of {device} to {mode}',
          icon: 'sun-snow',
          openArgs: [HEATING_CIRCUIT, MODE_ARG],
        },
      ],
    }),
    /** Set a circuit's summer or winter mode. */
    setCircuitSummerWinter: method(z.object({ deviceId, circuitId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitSummerWinter',
          label: 'Set circuit summer / winter',
          phrase: 'Set {circuitId} of {device} to {mode}',
          icon: 'sun',
          openArgs: [HEATING_CIRCUIT, MODE_ARG],
        },
      ],
    }),
    /** Set a circuit's comfort temperature. */
    setCircuitComfortSetpoint: method(z.object({ deviceId, circuitId, temp }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitComfortSetpoint',
          label: 'Set comfort temperature',
          phrase: 'Set the comfort temperature of {circuitId} on {device} to {temp}',
          icon: 'thermometer-sun',
          openArgs: [HEATING_CIRCUIT, TEMP_ARG],
        },
      ],
    }),
    /** Set a circuit's eco temperature. */
    setCircuitEcoSetpoint: method(z.object({ deviceId, circuitId, temp }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitEcoSetpoint',
          label: 'Set eco temperature',
          phrase: 'Set the eco temperature of {circuitId} on {device} to {temp}',
          icon: 'leaf',
          openArgs: [HEATING_CIRCUIT, TEMP_ARG],
        },
      ],
    }),
    /** Set a circuit's maximum flow temperature. */
    setCircuitMaxFlowTemp: method(z.object({ deviceId, circuitId, temp }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitMaxFlowTemp',
          label: 'Set maximum flow temperature',
          phrase: 'Set the maximum flow temperature of {circuitId} on {device} to {temp}',
          icon: 'flame',
          openArgs: [HEATING_CIRCUIT, TEMP_ARG],
        },
      ],
    }),
    // Hot water.
    /** Set the operation mode of the domestic hot water circuit. */
    setDhwOperationMode: method(z.object({ deviceId, circuitId, mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.dhwOperationMode',
          label: 'Set hot water mode',
          phrase: 'Set hot water {circuitId} of {device} to {mode}',
          icon: 'shower-head',
          openArgs: [HOT_WATER_CIRCUIT, MODE_ARG],
        },
      ],
    }),
    /** Set the hot water temperature level of a circuit. */
    setDhwTemperatureLevel: method(z.object({ deviceId, circuitId, level: mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.dhwTemperatureLevel',
          label: 'Set hot water level',
          phrase: 'Set hot water {circuitId} of {device} to level {level}',
          icon: 'droplet',
          openArgs: [HOT_WATER_CIRCUIT, LEVEL_ARG],
        },
      ],
    }),
    /** Set how many minutes a hot water charge runs. */
    setDhwChargeDuration: method(
      z.object({ deviceId, circuitId, minutes: z.number().int().positive() }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'heatPump.dhwChargeDuration',
            label: 'Set hot water charge duration',
            phrase: 'Set the charge of hot water {circuitId} on {device} to {minutes} min',
            icon: 'timer',
            openArgs: [HOT_WATER_CIRCUIT, MINUTES_ARG],
          },
        ],
      },
    ),
    /** Start an extra-hot-water charge now: an action, not a stored mode. */
    startExtraHotWater: method(z.object({ deviceId, circuitId }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.extraHotWater',
          label: 'Start extra hot water',
          phrase: 'Start an extra hot water charge of {circuitId} on {device}',
          icon: 'droplets',
          openArgs: [HOT_WATER_CIRCUIT],
        },
      ],
    }),
    /** Set how a heating circuit is regulated (`controlType` on the status circuit lists the values). */
    setCircuitControlType: method(z.object({ deviceId, circuitId, controlType: mode }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitControlType',
          label: 'Set circuit control type',
          phrase: 'Set the control type of {circuitId} on {device} to {controlType}',
          icon: 'sliders-horizontal',
          openArgs: [
            HEATING_CIRCUIT,
            {
              key: 'controlType',
              label: 'Control type',
              offer: { kind: 'text' },
            },
          ],
        },
      ],
    }),
    /** Set the target temperature a heating circuit holds now (the same write as its climate child). */
    setCircuitTargetTemp: method(z.object({ deviceId, circuitId, temp }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.circuitTargetTemp',
          label: 'Set circuit target temperature',
          phrase: 'Set the target temperature of {circuitId} on {device} to {temp}',
          icon: 'thermometer',
          openArgs: [HEATING_CIRCUIT, TEMP_ARG],
        },
      ],
    }),
    /** Set the temperature one hot water level (low / high / eco) heats to. */
    setDhwLevelTemp: method(z.object({ deviceId, circuitId, level: mode, temp }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'heatPump.dhwLevelTemp',
          label: 'Set hot water level temperature',
          phrase: 'Set level {level} of hot water {circuitId} on {device} to {temp}',
          icon: 'thermometer-sun',
          openArgs: [HOT_WATER_CIRCUIT, LEVEL_ARG, TEMP_ARG],
        },
      ],
    }),
  },
  vocabulary: {
    noun: 'Heat pump settings',
    order: 4010,
  },
} as const satisfies CapabilityDefinition

export type IHeatPumpControlProvider = InferProvider<typeof heatPumpControlCapability>
