/**
 * The heat pump's contribution to a hero (D1152): the compressor scene, every
 * circuit as a row with its own label and icon, the powers as pills (the
 * instantaneous COP is "—" when it cannot be computed) and a "System" group with
 * one selector per mode. Values and their limits come from the slice, which the
 * gateway filled: a selector with no allowed value is not drawn, a missing
 * reading is never a 0 (D393).
 */
import {
  HeatPumpStatusSchema,
  heatPumpInstantCop,
  type HeatPumpCircuit,
  type HeatPumpOptionSetting,
  type HeatPumpStatus,
} from '../../capabilities/heat-pump-status.cap.js'
import { contribution, fact, reading, type HeroContribution } from './hero-contribution-kit.js'
import type { TileHeatActivity } from '../tile/tile-vocabulary.js'
import {
  heatPumpActiveCircuitOf,
  heatPumpActivityOf,
  heatPumpRunningOf,
  type HeatPumpActivity,
} from './heating-activity.js'
import type { HeroFragment } from './hero-fragment.js'
import type { HeroControl, HeroFact, HeroPill, HeroRow, HeroSideTile } from './hero-model.js'
import { formatDegrees, thermalStatusText } from './climate-view.js'
import {
  type Draft,
  type HeroPhrase,
  NOT_REPORTED_PHRASE,
  heroNumber,
  heroPhrase,
  heroValue,
} from './hero-draft.js'

const CAP = 'heat-pump-control'

const same = (text: string | HeroPhrase): HeroPhrase => heroValue(text)

/** The words of the values the gateway names; a value not listed is drawn as the gateway wrote it. */
const VALUE_LABELS: Readonly<Record<string, HeroPhrase>> = {
  off: heroPhrase('heatPump.valueLabels.off', 'Off'),
  on: heroPhrase('heatPump.valueLabels.on', 'On'),
  auto: heroPhrase('heatPump.valueLabels.auto', 'Auto'),
  manual: heroPhrase('heatPump.valueLabels.manual', 'Manual'),
  low: heroPhrase('heatPump.valueLabels.low', 'Low'),
  high: heroPhrase('heatPump.valueLabels.high', 'High'),
  eco: heroPhrase('heatPump.valueLabels.eco', 'Eco'),
  heat: heroPhrase('heatPump.valueLabels.heat', 'Heat'),
  cool: heroPhrase('heatPump.valueLabels.cool', 'Cool'),
  heatCool: heroPhrase('heatPump.valueLabels.heatCool', 'Heat/cool'),
  ownprogram: heroPhrase('heatPump.valueLabels.ownprogram', 'Programme'),
}

function valueLabel(value: string): HeroPhrase {
  const known = VALUE_LABELS[value]
  if (known !== undefined) return known
  const holiday = /^hm(\d+)$/.exec(value)
  if (holiday?.[1] !== undefined)
    return heroPhrase('heatPump.valueLabel.else', 'Programme {holiday}', {
      holiday: String(holiday[1]),
    })
  return same(value)
}

function optionLabels(allowed: readonly string[]): Readonly<Record<string, HeroPhrase>> {
  return Object.fromEntries(allowed.map((value) => [value, valueLabel(value)]))
}

function picker(
  id: string,
  label: HeroPhrase,
  setting: HeroOptionSettingView,
  method: string,
  args: Readonly<Record<string, string>>,
  valueArg = 'mode',
): Draft<HeroControl> {
  return {
    kind: 'picker',
    id,
    label,
    current: setting.value,
    options: [...setting.allowed],
    optionLabels: optionLabels(setting.allowed),
    call: { cap: CAP, method, args: { ...args } },
    valueArg,
  }
}

type HeroOptionSettingView = HeatPumpOptionSetting

/** A selector exists only where the gateway named values to choose from. */
function choosable(setting: HeatPumpOptionSetting | null): setting is HeatPumpOptionSetting {
  return setting !== null && setting.allowed.length > 0
}

function circuitControl(circuit: HeatPumpCircuit): Draft<HeroControl> | null {
  const args = { circuitId: circuit.id }
  if (circuit.kind === 'dhw' && choosable(circuit.temperatureLevel)) {
    return picker(
      `heat-pump.${circuit.id}.level`,
      heroPhrase('heatPump.circuitControl.dhw', 'Level'),
      circuit.temperatureLevel,
      'setDhwTemperatureLevel',
      args,
      'level',
    )
  }
  if (!choosable(circuit.operationMode)) return null
  const method = circuit.kind === 'dhw' ? 'setDhwOperationMode' : 'setCircuitOperationMode'
  return picker(
    `heat-pump.${circuit.id}.mode`,
    heroPhrase('heatPump.circuitControl', 'Mode'),
    circuit.operationMode,
    method,
    args,
  )
}

/** A circuit with no reading is still a row: it shows that nothing is known, not nothing. */
const UNKNOWN_STATUS = NOT_REPORTED_PHRASE

function circuitRow(circuit: HeatPumpCircuit): Draft<HeroRow> {
  const control = circuitControl(circuit)
  const status = thermalStatusText(circuit.targetTemp, circuit.currentTemp) ?? UNKNOWN_STATUS
  return {
    id: 'circuit',
    label: same(circuit.label),
    icon: circuit.icon,
    status,
    controls: control === null ? [] : [control],
  }
}

const kilowatts = (watts: number): HeroPhrase => heroNumber(watts / 1000, 2, ' kW')

/** A COP that cannot be computed is still the pill: "—", never an absent reading (D393). */
function copPill(cop: number | null): Draft<HeroPill> {
  if (cop === null) {
    return {
      icon: 'gauge',
      text: heroPhrase('heatPump.copPill.text.cop', 'Instantaneous COP —'),
      tone: 'muted',
    }
  }
  return {
    icon: 'gauge',
    text: heroPhrase('heatPump.copPill.text', 'Instantaneous COP {text}', {
      text: heroNumber(cop, 1),
    }),
    tone: 'success',
  }
}

function powerPills(status: HeatPumpStatus): readonly Draft<HeroPill>[] {
  const { thermalW, electricalW } = status.power
  const pills: Draft<HeroPill>[] = []
  if (thermalW !== null) {
    pills.push({
      icon: 'flame',
      text: heroPhrase('heatPump.powerPills.thermal', 'Thermal {kilowatts}', {
        kilowatts: kilowatts(thermalW),
      }),
      tone: 'muted',
    })
  }
  if (electricalW !== null) {
    pills.push({
      icon: 'zap',
      text: heroPhrase('heatPump.powerPills.electrical', 'Electrical {kilowatts}', {
        kilowatts: kilowatts(electricalW),
      }),
      tone: 'muted',
    })
  }
  pills.push(copPill(heatPumpInstantCop(status.power)))
  return pills
}

interface SystemModeDef {
  readonly key: keyof HeatPumpStatus['system']
  readonly label: HeroPhrase
  readonly icon: Draft<HeroRow>['icon']
  readonly method: string
}

/** The independent system modes, in the order the card draws them. */
const SYSTEM_MODES: readonly SystemModeDef[] = [
  {
    key: 'silent',
    label: heroPhrase('heatPump.systemModes.silent', 'Silent'),
    icon: 'volume-x',
    method: 'setSilentMode',
  },
  {
    key: 'away',
    label: heroPhrase('heatPump.systemModes.away', 'Away'),
    icon: 'plane',
    method: 'setAwayMode',
  },
  {
    key: 'additionalHeater',
    label: heroPhrase('heatPump.systemModes.additionalHeater', 'Additional heater'),
    icon: 'flame',
    method: 'setAdditionalHeaterMode',
  },
  {
    key: 'holiday',
    label: heroPhrase('heatPump.systemModes.holiday', 'Holiday'),
    icon: 'tree-palm',
    method: 'setHolidayMode',
  },
]

const SYSTEM_GROUP = heroPhrase('heatPump.systemGroup', 'System')

const PROGRAMME = /^hm\d+$/

/**
 * Holiday is two segments, off / programme. Choosing "programme" keeps the programme
 * that is set, else the first one the gateway allowed, so a write never leaves
 * `allowed`. The full hm1..hm8 pick is not in the hero (D1152). A holiday whose values
 * are not programmes keeps the plain selector.
 */
function holidayRow(def: SystemModeDef, setting: HeatPumpOptionSetting): Draft<HeroRow> | null {
  if (!setting.allowed.includes('off')) return null
  const current = setting.value !== null && PROGRAMME.test(setting.value) ? setting.value : null
  const programme = current ?? setting.allowed.find((v) => PROGRAMME.test(v))
  if (programme === undefined) return null
  const control = picker(
    'heat-pump.system.holiday',
    def.label,
    { value: setting.value, allowed: ['off', programme] },
    def.method,
    {},
  )
  const number = programme.slice(2)
  return {
    id: 'system-mode',
    label: def.label,
    group: SYSTEM_GROUP,
    icon: def.icon,
    status:
      current === null
        ? null
        : heroPhrase('heatPump.holidayRow.status.else', 'Programme {value}', {
            value: String(number),
          }),
    controls: [
      control.kind === 'picker'
        ? {
            ...control,
            optionLabels: {
              off: heroPhrase('heatPump.holidayRow.controls.optionLabels.off.picker', 'Off'),
              [programme]: heroPhrase(
                'heatPump.holidayRow.controls.optionLabels.programme.picker',
                'Programme',
              ),
            },
          }
        : control,
    ],
  }
}

function systemRows(status: HeatPumpStatus): readonly Draft<HeroRow>[] {
  const rows: Draft<HeroRow>[] = []
  for (const def of SYSTEM_MODES) {
    const setting = status.system[def.key]
    if (!choosable(setting)) continue
    if (def.key === 'holiday') {
      const holiday = holidayRow(def, setting)
      if (holiday !== null) {
        rows.push(holiday)
        continue
      }
    }
    rows.push({
      id: 'system-mode',
      label: def.label,
      group: SYSTEM_GROUP,
      icon: def.icon,
      status: null,
      controls: [picker(`heat-pump.system.${def.key}`, def.label, setting, def.method, {})],
    })
  }
  return rows
}

function tile(id: string, label: HeroPhrase, value: string | HeroPhrase): Draft<HeroSideTile> {
  return { id, label, value: same(value) }
}

function tilesOf(status: HeatPumpStatus): {
  left: Draft<HeroSideTile>[]
  right: Draft<HeroSideTile>[]
} {
  const { supply, return: back, outdoor } = status.temperatures
  const left: Draft<HeroSideTile>[] = []
  const right: Draft<HeroSideTile>[] = []
  if (supply !== null)
    left.push(tile('supply', heroPhrase('heatPump.tiles.supply', 'Supply'), formatDegrees(supply)))
  if (back !== null)
    left.push(tile('return', heroPhrase('heatPump.tiles.return', 'Return'), formatDegrees(back)))
  if (outdoor !== null)
    right.push(
      tile('outdoor', heroPhrase('heatPump.tiles.outdoor', 'Outdoor'), formatDegrees(outdoor)),
    )
  if (status.waterPressureBar !== null) {
    right.push(
      tile(
        'pressure',
        heroPhrase('heatPump.tiles.pressure', 'Pressure'),
        heroNumber(status.waterPressureBar, 1, ' bar'),
      ),
    )
  }
  return { left, right }
}

/**
 * The tone the tile takes for what the pump does; heating water and heating a room look the same.
 * A pump that runs without saying which names no activity: it keeps the amber of a device that is on.
 */
const TILE_ACTIVITY: Readonly<Record<HeatPumpActivity, TileHeatActivity | undefined>> = {
  heat: 'heat',
  dhw: 'heat',
  cool: 'cool',
  running: undefined,
  idle: 'idle',
}

/** What the active circuit does, in the caption's words; no line for a pump that rests. */
function captionOf(status: HeatPumpStatus, activity: HeatPumpActivity): HeroPhrase | undefined {
  const circuit = heatPumpActiveCircuitOf(status)
  if (circuit === undefined || activity === 'idle') return undefined
  const label = circuit.label.toUpperCase()
  return activity === 'cool'
    ? heroPhrase('heatPump.heatPump.caption.cooling', '{label} · COOLING', { label })
    : heroPhrase('heatPump.heatPump.caption.charging', '{label} · HEATING', { label })
}

const heatPumpContribution = contribution(
  'heat-pump-status',
  HeatPumpStatusSchema,
  (slice): HeroFragment => {
    if (slice === undefined) return { reading: reading('climate-control', 'unknown') }
    const running = heatPumpRunningOf(slice)
    const facts: Draft<HeroFact>[] = []
    if (slice.power.electricalW !== null) {
      facts.push(fact('power', 'zap', same(`${Math.round(slice.power.electricalW)} W`)))
    }
    if (slice.power.compressorPct !== null) {
      facts.push(
        fact(
          'level',
          'gauge',
          heroPhrase('heatPump.heatPump.else', 'Compressor {compressorPct} %', {
            compressorPct: String(Math.round(slice.power.compressorPct)),
          }),
        ),
      )
    }
    const activity = heatPumpActivityOf(slice)
    const tileActivity = TILE_ACTIVITY[activity]
    const caption = captionOf(slice, activity)
    const tiles = tilesOf(slice)
    const pills = powerPills(slice)
    const rows: Draft<HeroRow>[] = [
      ...slice.circuits.map(circuitRow),
      ...(pills.length === 0
        ? []
        : [
            {
              id: 'heat-pump-power' as const,
              icon: 'zap' as const,
              status: null,
              controls: [],
              pills: [...pills],
            },
          ]),
      ...systemRows(slice),
    ]
    return {
      reading: reading(
        'climate-control',
        running === true ? 'running' : running === false ? 'idle' : 'on',
      ),
      tileState: {
        kind: 'heat-pump',
        state: running === false ? 'idle' : 'running',
        ...(tileActivity === undefined ? {} : { activity: tileActivity }),
      },
      title: heroPhrase('heatPump.heatPump.title', 'Heat pump'),
      ...(caption === undefined ? {} : { caption }),
      facts,
      ...(tiles.left.length === 0 && tiles.right.length === 0 ? {} : { tiles }),
      ...(slice.power.electricalW === null
        ? {}
        : {
            consumption: {
              priority: 1,
              slot: {
                kind: 'power' as const,
                watts: slice.power.electricalW,
                detail:
                  slice.power.thermalW === null
                    ? []
                    : [
                        {
                          id: 'thermal',
                          label: heroPhrase(
                            'heatPump.heatPump.consumption.slot.detail.label.else',
                            'Thermal',
                          ),
                          value: Math.round(slice.power.thermalW),
                          unit: 'W',
                        },
                      ],
              },
            },
          }),
      rows,
    }
  },
)

export const HEAT_PUMP_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  'heat-pump-status': heatPumpContribution,
}
