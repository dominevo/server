import {
  FanOscillationAxisSchema,
  type HeroOscillationAxis,
  oscillationControlsOf,
} from '@dominevo/types'
import {
  AngleRangeArc,
  type CardOrientation,
  DialTrack,
  FanCard,
  type FanCardActions,
  type FanCardModel,
} from '@dominevo/ui-library'
import { type GalleryEntry, listEntry } from './gallery-model'

// i18n-ignore-start: sample content shown by the gallery, never operator copy
type AxisName = 'horizontal' | 'vertical'

interface AxisReadings {
  readonly oscillating: boolean | null
  readonly sweepFrom: number | null
  readonly sweepTo: number | null
  readonly angle: number | null
  readonly min: number | null
  readonly max: number | null
  readonly step: number | null
  readonly minSpan: number | null
}

const SWEEPING: AxisReadings = {
  oscillating: true,
  sweepFrom: -45,
  sweepTo: 45,
  angle: 0,
  min: -60,
  max: 60,
  step: 5,
  minSpan: 30,
}

/** One axis as the hub's hero model lists it: the readings plus the chips and steps computed from them. */
function axis(name: AxisName, readings: Partial<AxisReadings> = {}): HeroOscillationAxis {
  const r = { ...SWEEPING, ...readings }
  const controls = oscillationControlsOf(FanOscillationAxisSchema.parse(r))
  return {
    axis: name,
    label:
      name === 'horizontal'
        ? { en: 'Horizontal', it: 'Orizzontale' }
        : { en: 'Vertical', it: 'Verticale' },
    icon: name === 'horizontal' ? 'move-horizontal' : 'move-vertical',
    ...r,
    spanOptions: [...controls.spanOptions],
    spans: controls.spans.map((span) => ({ ...span })),
    from: controls.from,
    to: controls.to,
    fixed: controls.fixed,
  }
}

const NO_LIMITS: Partial<AxisReadings> = {
  sweepFrom: null,
  sweepTo: null,
  min: null,
  max: null,
  step: null,
  minSpan: null,
}

const noop = (): void => undefined
const ACTIONS: FanCardActions = {
  onPower: noop,
  onSpeed: noop,
  onPreset: noop,
  onDirection: noop,
  onOscillating: noop,
  onAxis: noop,
  onTimerStart: async () => ({ ok: false, reason: 'unsupported-device', maxSeconds: null }),
  onTimerStop: async () => undefined,
  onTimerSave: async () => undefined,
}

function model(axes: FanCardModel['axes'], oscillating: boolean | null = null): FanCardModel {
  return {
    common: {
      name: 'Studio fan',
      integration: null,
      online: true,
      offlineLabel: null,
      readOnly: false,
      notice: null,
      power: null,
      battery: null,
      supply: null,
      consumables: null,
      remote: null,
      history: null,
    },
    on: true,
    since: null,
    speed: 60,
    speedStep: 10,
    presets: [],
    preset: null,
    direction: null,
    oscillating,
    axes,
    timer: null,
  }
}

function fan(
  orientation: CardOrientation,
  axes: FanCardModel['axes'],
  oscillating: boolean | null = null,
) {
  return (
    <div className={orientation === 'horizontal' ? 'w-[44rem] max-w-full' : 'w-80 max-w-full'}>
      <FanCard model={model(axes, oscillating)} actions={ACTIONS} orientation={orientation} />
    </div>
  )
}

const TWO_AXES: FanCardModel['axes'] = {
  horizontal: axis('horizontal'),
  vertical: axis('vertical', { sweepFrom: 0, sweepTo: 60, angle: 15, min: -30, max: 90 }),
}
const ONE_FIXED: FanCardModel['axes'] = {
  horizontal: axis('horizontal', { oscillating: false, angle: -15 }),
  vertical: null,
}
const UNKNOWN_LIMITS: FanCardModel['axes'] = {
  horizontal: axis('horizontal', NO_LIMITS),
  vertical: null,
}
export const DEVICE_CARD_ENTRIES: readonly GalleryEntry[] = [
  listEntry(
    'FanCard',
    [
      ['Layout=large, Axes=two', () => fan('horizontal', TWO_AXES)],
      ['Layout=compact, Axes=two', () => fan('vertical', TWO_AXES)],
      ['Layout=large, Axes=one fixed', () => fan('horizontal', ONE_FIXED)],
      ['Layout=large, Limits=unknown', () => fan('horizontal', UNKNOWN_LIMITS)],
      ['Layout=large, Oscillation=single switch', () => fan('horizontal', null, true)],
    ],
    {
      wide: true,
      limit:
        'The compact card opens its axis controls in a popover, which a static page cannot hold open.',
    },
  ),
  listEntry(
    'AngleRangeArc',
    [
      [
        'Orientation=horizontal',
        () => (
          <div className="w-72">
            <AngleRangeArc
              min={-60}
              max={60}
              step={5}
              minSpan={30}
              from={-45}
              to={45}
              ariaLabel="Horizontal oscillation"
              onCommit={noop}
            />
          </div>
        ),
      ],
      [
        'Orientation=vertical',
        () => (
          <div className="w-56">
            <AngleRangeArc
              min={-30}
              max={90}
              step={5}
              minSpan={30}
              from={0}
              to={60}
              orientation="vertical"
              ariaLabel="Vertical oscillation"
              onCommit={noop}
            />
          </div>
        ),
      ],
    ],
    { covers: ['AxisControls'] },
  ),
  listEntry('DialTrack', [
    ['Tone=off', () => <DialTrack tone="off">Off</DialTrack>],
    [
      'Tone=heat, Ring=on',
      () => (
        <DialTrack tone="heat" ring>
          Heating
        </DialTrack>
      ),
    ],
  ]),
]
// i18n-ignore-end
