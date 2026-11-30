import { type ReactElement, useState } from 'react'
import { formatNumeric } from '../../../../lib/format-numeric'
import { type UiTextFn, useUiText } from '../../../../contexts/ui-text'
import type { CardGlyph } from '../../icons'
import { AmbientFx } from '../../illustrations/AmbientFx'
import { HeatPumpIllustration } from '../../illustrations/HeatPumpIllustration'
import { ButtonGroup } from '../../parts/ButtonGroup'
import { CardButton } from '../../parts/CardButton'
import { LevelBar } from '../../parts/LevelBar'
import { MenuButton } from '../../parts/MenuButton'
import { PopoverButton } from '../../parts/PopoverButton'
import { type ColumnItem, columnValue } from '../../shell/column-items'
import { type BottomRow, rowButtons } from '../../shell/bottom-rows'
import { DeviceCard, type DeviceCardSceneView } from '../../shell/DeviceCard'
import type { SceneZones } from '../../shell/SceneGrid'
import type { CardOrientation, CardTone } from '../../shell/model'
import type {
  HeatPumpActivity,
  HeatPumpCardActions,
  HeatPumpCardModel,
  HeatPumpCircuitView,
  HeatPumpSystemModeId,
  HeatPumpSystemModeView,
} from './model'

export interface HeatPumpCardProps {
  readonly model: HeatPumpCardModel
  readonly actions: HeatPumpCardActions
  readonly orientation?: CardOrientation
  readonly showName?: boolean
  /** The scene shown first: `overview` (default), `circuits`, `hotWater` or `system`. */
  readonly initialScene?: string
}

const TONE: Readonly<Record<HeatPumpActivity, CardTone>> = {
  heat: 'primary',
  dhw: 'primary',
  cool: 'info',
  defrost: 'info',
  idle: 'muted',
}

const SYSTEM_GLYPH: Readonly<Record<HeatPumpSystemModeId, CardGlyph>> = {
  silent: 'mute',
  away: 'away',
  additionalHeater: 'flame',
  holiday: 'holiday',
}

export function heatPumpStateLabel(activity: HeatPumpActivity, t: UiTextFn): string {
  switch (activity) {
    case 'heat':
      return t('uiLibrary.deviceCard.heatPump.heating', 'Heating')
    case 'dhw':
      return t('uiLibrary.deviceCard.heatPump.hotWater', 'Hot water')
    case 'cool':
      return t('uiLibrary.deviceCard.heatPump.cooling', 'Cooling')
    case 'defrost':
      return t('uiLibrary.deviceCard.heatPump.defrost', 'Defrosting')
    case 'idle':
      return t('uiLibrary.deviceCard.heatPump.idle', 'Standby')
  }
}

function systemModeLabel(id: HeatPumpSystemModeId, t: UiTextFn): string {
  switch (id) {
    case 'silent':
      return t('uiLibrary.deviceCard.heatPump.silent', 'Silent')
    case 'away':
      return t('uiLibrary.deviceCard.heatPump.away', 'Away')
    case 'additionalHeater':
      return t('uiLibrary.deviceCard.heatPump.additionalHeater', 'Additional heater')
    case 'holiday':
      return t('uiLibrary.deviceCard.heatPump.holiday', 'Holiday')
  }
}

const degrees = (value: number | null, precision: number | undefined): string | null =>
  value === null ? null : `${formatNumeric(value, precision)}°`
const kilowatts = (watts: number | null, precision: number | undefined): string | null =>
  watts === null ? null : `${formatNumeric(watts / 1000, precision)} kW` // i18n-ignore: unit symbol

/** A reading the gateway may not report: a dash, never a zero. */
function reading(id: string, label: string, value: string | null): ColumnItem {
  return columnValue(id, {
    value: value ?? '—',
    caption: label,
    tone: value === null ? 'muted' : 'primary',
    testId: `dc-hp-${id}`,
  })
}

/** The reading and its setpoint ("20.5° → 21°"), else the circuit's own detail. */
function circuitSummary(circuit: HeatPumpCircuitView): string | null {
  return circuit.current !== null && circuit.target !== null
    ? `${circuit.current} → ${circuit.target}`
    : circuit.detail
}

/** Past this many circuits the editor shows one at a time, picked with sub-chips. */
const CIRCUITS_AS_ROWS = 3

function CircuitPicker({
  circuit,
  onPick,
  t,
}: {
  readonly circuit: HeatPumpCircuitView
  readonly onPick: HeatPumpCardActions['onCircuit']
  readonly t: UiTextFn
}): ReactElement {
  const picker = circuit.picker
  return (
    <div
      data-testid={`dc-hp-edit-${circuit.id}`}
      className="grid w-full justify-items-center gap-1 border-b border-border-subtle pb-2 last:border-b-0"
    >
      <div className="text-sm font-semibold">
        {circuit.label}
        {circuitSummary(circuit) === null ? null : (
          <small className="ml-1 font-normal text-foreground-muted">
            {circuitSummary(circuit)}
          </small>
        )}
      </div>
      {picker === null ? null : (
        <ButtonGroup
          testId={`dc-hp-circuit-${circuit.id}-${picker.kind}`}
          ariaLabel={
            picker.kind === 'level'
              ? t('uiLibrary.deviceCard.heatPump.level', 'Level')
              : t('uiLibrary.deviceCard.heatPump.mode', 'Mode')
          }
          options={picker.options}
          value={picker.value}
          onChange={(value) => onPick(circuit.id, picker.kind, value)}
        />
      )}
    </div>
  )
}

/**
 * Every circuit of a group with its selector, applied at once. Up to three
 * are rows; more are picked one at a time with sub-chips.
 */
function CircuitEditor({
  circuits,
  onPick,
  t,
}: {
  readonly circuits: readonly HeatPumpCircuitView[]
  readonly onPick: HeatPumpCardActions['onCircuit']
  readonly t: UiTextFn
}): ReactElement {
  const [chosen, setChosen] = useState<string | null>(null)
  if (circuits.length <= CIRCUITS_AS_ROWS) {
    return (
      <div className="grid w-full gap-2" data-testid="dc-hp-editor">
        {circuits.map((c) => (
          <CircuitPicker key={c.id} circuit={c} onPick={onPick} t={t} />
        ))}
      </div>
    )
  }
  const shown = circuits.find((c) => c.id === chosen) ?? circuits[0]
  return (
    <div className="grid w-full justify-items-center gap-2" data-testid="dc-hp-editor">
      <div className="max-w-full overflow-x-auto">
        <ButtonGroup
          testId="dc-hp-circuit-chips"
          ariaLabel={t('uiLibrary.deviceCard.heatPump.circuit', 'Circuit')}
          options={circuits.map((c) => ({ id: c.id, label: c.label }))}
          value={shown?.id ?? null}
          onChange={setChosen}
          actuates={false}
        />
      </div>
      {shown === undefined ? null : <CircuitPicker circuit={shown} onPick={onPick} t={t} />}
    </div>
  )
}

function CircuitButton({
  circuit,
  onPick,
  t,
}: {
  readonly circuit: HeatPumpCircuitView
  readonly onPick: HeatPumpCardActions['onCircuit']
  readonly t: UiTextFn
}): ReactElement {
  const picker = circuit.picker
  return (
    <PopoverButton
      testId={`dc-hp-circuit-${circuit.id}`}
      ariaLabel={t('uiLibrary.deviceCard.heatPump.openCircuit', 'Open {{name}}', {
        name: circuit.label,
      })}
      label={
        <span className="truncate">
          {`${circuit.label} · ${circuit.status}`}
          {circuitSummary(circuit) === null ? null : (
            <small className="ml-1 text-foreground-muted">{circuitSummary(circuit)}</small>
          )}
        </span>
      }
    >
      <div className="text-sm font-semibold">{circuit.label}</div>
      {picker === null ? (
        <div className="text-xs text-foreground-muted">
          {t('uiLibrary.deviceCard.heatPump.noSettings', 'Nothing to set on this circuit')}
        </div>
      ) : (
        <ButtonGroup
          testId={`dc-hp-circuit-${circuit.id}-${picker.kind}`}
          ariaLabel={
            picker.kind === 'level'
              ? t('uiLibrary.deviceCard.heatPump.level', 'Level')
              : t('uiLibrary.deviceCard.heatPump.mode', 'Mode')
          }
          options={picker.options}
          value={picker.value}
          onChange={(value) => onPick(circuit.id, picker.kind, value)}
        />
      )}
    </PopoverButton>
  )
}

function SystemMode({
  mode,
  onChange,
  t,
}: {
  readonly mode: HeatPumpSystemModeView
  readonly onChange: HeatPumpCardActions['onSystemMode']
  readonly t: UiTextFn
}): ReactElement {
  const label = systemModeLabel(mode.id, t)
  const toggleOn = mode.toggleOn
  if (toggleOn !== null) {
    const pressed = mode.value !== null && mode.value !== 'off'
    return (
      <CardButton
        glyph={SYSTEM_GLYPH[mode.id]}
        tone={pressed ? 'on' : 'default'}
        aria-pressed={pressed}
        data-testid={`dc-hp-system-${mode.id}`}
        onClick={() => onChange(mode.id, pressed ? 'off' : toggleOn)}
      >
        {label}
      </CardButton>
    )
  }
  const current = mode.options.find((o) => o.id === mode.value)
  return (
    <MenuButton
      testId={`dc-hp-system-${mode.id}`}
      ariaLabel={label}
      triggerLabel={current === undefined ? label : `${label} · ${current.label}`}
      options={mode.options.map((o) => ({
        ...o,
        glyph: SYSTEM_GLYPH[mode.id],
      }))}
      value={mode.value}
      onChange={(value) => onChange(mode.id, value)}
    />
  )
}

/** The lower area of the overview: one summary row per circuit (reading and setpoint). */
function summaryRows(
  model: HeatPumpCardModel,
  actions: HeatPumpCardActions,
  t: UiTextFn,
): readonly BottomRow[] {
  return model.circuits.map((c) =>
    rowButtons(`circuit-${c.id}`, {
      testId: `dc-hp-circuit-row-${c.id}`,
      buttons: [<CircuitButton key={c.id} circuit={c} onPick={actions.onCircuit} t={t} />],
    }),
  )
}

function editorRow(
  key: string,
  circuits: readonly HeatPumpCircuitView[],
  actions: HeatPumpCardActions,
  t: UiTextFn,
): readonly BottomRow[] {
  return circuits.length === 0
    ? []
    : [
        rowButtons(key, {
          buttons: [
            <CircuitEditor key={key} circuits={circuits} onPick={actions.onCircuit} t={t} />,
          ],
        }),
      ]
}

function systemRows(
  model: HeatPumpCardModel,
  actions: HeatPumpCardActions,
  t: UiTextFn,
): readonly BottomRow[] {
  return model.system.length === 0
    ? []
    : [
        rowButtons('system', {
          testId: 'dc-hp-system',
          buttons: model.system.map((m) => (
            <SystemMode key={m.id} mode={m} onChange={actions.onSystemMode} t={t} />
          )),
        }),
      ]
}

/**
 * A heat pump: the outdoor unit whose fan turns with the compressor, the loop
 * temperatures on the left, thermal and electrical power with the COP on the
 * right, and below one button per circuit (it opens that circuit's mode or
 * hot-water level) and the system modes the gateway declares. A value the
 * gateway does not report is a dash, never a zero.
 */
export function HeatPumpCard({
  model,
  actions,
  orientation = 'vertical',
  showName = true,
  initialScene,
}: HeatPumpCardProps): ReactElement {
  const t = useUiText()
  const cold = model.activity === 'cool' || model.activity === 'defrost'
  const comp = model.compressorPct
  const overview: SceneZones = {
    fx: (
      <AmbientFx
        role="heat-pump"
        activity={model.activity === 'idle' ? 'idle' : cold ? 'cool' : 'heat'}
        swing={false}
      />
    ),
    columns: {
      left: [
        reading(
          'outdoor',
          t('uiLibrary.deviceCard.heatPump.outdoor', 'Outdoor'),
          degrees(model.temperatures.outdoor, model.common.precision),
        ),
        reading(
          'supply',
          t('uiLibrary.deviceCard.heatPump.supply', 'Flow'),
          degrees(model.temperatures.supply, model.common.precision),
        ),
        reading(
          'return',
          t('uiLibrary.deviceCard.heatPump.return', 'Return'),
          degrees(model.temperatures.return, model.common.precision),
        ),
        reading(
          'pressure',
          t('uiLibrary.deviceCard.heatPump.pressure', 'Pressure'),
          model.pressureBar === null ? null : `${model.pressureBar} bar`,
        ),
      ],
      right: [
        reading(
          'thermal',
          t('uiLibrary.deviceCard.heatPump.thermal', 'Thermal'),
          kilowatts(model.thermalW, model.common.precision),
        ),
        reading(
          'electrical',
          t('uiLibrary.deviceCard.heatPump.electrical', 'Electrical'),
          kilowatts(model.electricalW, model.common.precision),
        ),
        reading(
          'cop',
          t('uiLibrary.deviceCard.heatPump.cop', 'COP'),
          model.cop === null ? null : formatNumeric(model.cop, model.common.precision),
        ),
      ],
    },
    image: (
      <div className="grid w-full min-w-26 max-w-52 justify-items-center gap-1.5">
        <HeatPumpIllustration compressorPct={comp} cold={cold} className="h-auto w-full" />
        <div
          data-testid="dc-hp-compressor"
          className="grid w-full gap-1 text-center text-xs text-foreground-muted"
        >
          {t('uiLibrary.deviceCard.heatPump.compressor', 'Compressor {{value}}', {
            value: comp === null ? '—' : `${Math.round(comp)}%`,
          })}
          <LevelBar
            percent={comp ?? 0}
            ariaLabel={t('uiLibrary.deviceCard.heatPump.compressorBar', 'Compressor speed')}
          />
        </div>
      </div>
    ),
    bottom: summaryRows(model, actions, t),
  }

  const heating = model.circuits.filter((c) => c.group === 'heating')
  const hotWater = model.circuits.filter((c) => c.group === 'hotWater')
  const sub = (bottom: readonly BottomRow[]): SceneZones => ({ image: null, bottom })
  const views: readonly DeviceCardSceneView[] = [
    {
      id: 'overview',
      label: t('uiLibrary.deviceCard.heatPump.sceneOverview', 'Overview'),
      scene: overview,
    },
    ...(heating.length === 0
      ? []
      : [
          {
            id: 'circuits',
            label: t('uiLibrary.deviceCard.heatPump.sceneCircuits', 'Circuits'),
            scene: sub(editorRow('edit-heating', heating, actions, t)),
          },
        ]),
    ...(hotWater.length === 0
      ? []
      : [
          {
            id: 'hotWater',
            label: t('uiLibrary.deviceCard.heatPump.hotWater', 'Hot water'),
            scene: sub(editorRow('edit-hotwater', hotWater, actions, t)),
          },
        ]),
    ...(model.system.length === 0
      ? []
      : [
          {
            id: 'system',
            label: t('uiLibrary.deviceCard.heatPump.sceneSystem', 'System'),
            scene: sub(systemRows(model, actions, t)),
          },
        ]),
  ]
  return (
    <DeviceCard
      kind="heat-pump"
      common={model.common}
      actions={actions}
      orientation={orientation}
      showName={showName}
      activity={model.activity}
      state={{
        label: heatPumpStateLabel(model.activity, t),
        since: model.since,
        tone: TONE[model.activity],
      }}
      scene={overview}
      sceneViews={views}
      {...(initialScene === undefined ? {} : { initialSceneView: initialScene })}
    />
  )
}
