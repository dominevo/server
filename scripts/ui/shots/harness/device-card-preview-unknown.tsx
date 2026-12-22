/**
 * The unknown-state page of the device-card fixtures (planning#1465): a bound
 * device that reports no state keeps its commands. `?type=unknown` draws the
 * six scenes the way the connected cards draw them after the first-push wait;
 * `?type=unknown-before` is the "unavailable" card they replace.
 */
import type { ReactElement, ReactNode } from 'react'
import {
  AlarmCard,
  AutomationCard,
  ApplianceCard,
  FanCard,
  HeaterCard,
  HumidifierCard,
  MediaPlayerCard,
  PetFeederCard,
  PlugCard,
  ScriptCard,
  ValveCard,
  WaterHeaterCard,
  ClimateCard,
  CoverCard,
  EmptyState,
  LightCard,
  LockCard,
  RobotCard,
} from '@dominevo/ui-library'
import { AlertTriangle } from 'lucide-react'
import {
  unknownStateFixtures,
  unknownStateMoreFixtures,
} from '../../../../packages/ui-library/src/composites/device-card/__fixtures__/unknown-state'

const noop = (): void => undefined

export const UNKNOWN_TYPES: ReadonlySet<string> = new Set([
  'unknown',
  'unknown-more',
  'unknown-before',
])

export interface UnknownCellProps {
  readonly id: string
  readonly caption: string
  readonly wide: boolean
  readonly children: ReactNode
}

export interface UnknownSceneProps {
  readonly type: string
  readonly Cell: (props: UnknownCellProps) => ReactElement
}

const KINDS = ['lock', 'light', 'cover', 'climate', 'alarm', 'vacuum'] as const

export function UnknownScene({ type, Cell }: UnknownSceneProps): ReactElement {
  if (type === 'unknown-before') {
    return (
      <>
        {KINDS.map((kind) => (
          <Cell key={kind} id={`unknown-before-${kind}`} caption={`${kind} (before)`} wide={false}>
            <div
              className="w-full rounded-xl border border-border bg-surface"
              data-testid="dc-state-unavailable"
            >
              <EmptyState
                icon={AlertTriangle}
                title="This device card is unavailable"
                description="The device has not reported its state yet."
              />
            </div>
          </Cell>
        ))}
      </>
    )
  }
  if (type === 'unknown-more') return <MoreScene Cell={Cell} />
  const m = unknownStateFixtures()
  const cell = (kind: (typeof KINDS)[number], card: ReactElement): ReactElement => (
    <Cell key={kind} id={`unknown-${kind}`} caption={`${kind} (state unknown)`} wide={false}>
      {card}
    </Cell>
  )
  return (
    <>
      {cell(
        'lock',
        <LockCard model={m.lock} actions={{ onLock: noop, onUnlock: noop, onOpen: noop }} />,
      )}
      {cell(
        'light',
        <LightCard
          model={m.light}
          actions={{ onPower: noop, onBrightness: noop, onColor: noop, onWhite: noop }}
        />,
      )}
      {cell(
        'cover',
        <CoverCard
          model={m.cover}
          actions={{ onOpen: noop, onClose: noop, onStop: noop, onPosition: noop, onTilt: noop }}
        />,
      )}
      {cell(
        'climate',
        <ClimateCard
          model={m.climate}
          actions={{
            onPower: noop,
            onTarget: noop,
            onMode: noop,
            onFan: noop,
            onSwing: noop,
            onSwingHorizontal: noop,
            onRange: noop,
            onPreset: noop,
            onHeatCool: noop,
          }}
        />,
      )}
      {cell('alarm', <AlarmCard model={m.alarm} actions={{ onArm: noop, onDisarm: noop }} />)}
      {cell(
        'vacuum',
        <RobotCard
          model={m.vacuum}
          actions={{
            onStart: noop,
            onPause: noop,
            onDock: noop,
            onStop: noop,
            onLocate: noop,
            onSuction: noop,
          }}
        />,
      )}
    </>
  )
}

/** Every function the card's actions ask for, doing nothing. */
function actionsOf<K extends string>(...keys: readonly K[]): Record<K, () => void> {
  return Object.fromEntries(keys.map((key) => [key, noop])) as Record<K, () => void>
}

function MoreScene({ Cell }: { readonly Cell: UnknownSceneProps['Cell'] }): ReactElement {
  const m = unknownStateMoreFixtures()
  const timer = ['onTimerStart', 'onTimerStop', 'onTimerSave'] as const
  const cell = (kind: string, card: ReactElement): ReactElement => (
    <Cell key={kind} id={`unknown-${kind}`} caption={`${kind} (state unknown)`} wide={false}>
      {card}
    </Cell>
  )
  return (
    <>
      {cell(
        'plug',
        <PlugCard model={m.plug} actions={actionsOf('onPower', 'onPowerCycle', ...timer)} />,
      )}
      {cell('heater', <HeaterCard model={m.heater} actions={actionsOf('onPower', ...timer)} />)}
      {cell(
        'valve',
        <ValveCard
          model={m.valve}
          actions={actionsOf('onOpen', 'onClose', 'onStop', 'onPosition')}
        />,
      )}
      {cell(
        'fan',
        <FanCard
          model={m.fan}
          actions={actionsOf(
            'onPower',
            'onSpeed',
            'onPreset',
            'onDirection',
            'onOscillating',
            'onAxis',
            ...timer,
          )}
        />,
      )}
      {cell(
        'humidifier',
        <HumidifierCard
          model={m.humidifier}
          actions={actionsOf('onPower', 'onTarget', 'onMode')}
        />,
      )}
      {cell(
        'water-heater',
        <WaterHeaterCard
          model={m.waterHeater}
          actions={actionsOf('onPower', 'onTarget', 'onMode', 'onAway')}
        />,
      )}
      {cell(
        'media',
        <MediaPlayerCard
          model={m.media}
          actions={actionsOf(
            'onPower',
            'onVolumeUp',
            'onVolumeDown',
            'onVolume',
            'onMute',
            'onSource',
            'onSeek',
            'onPlay',
            'onPause',
            'onStop',
            'onNext',
            'onPrevious',
            'onShuffle',
            'onRepeat',
          )}
        />,
      )}
      {cell(
        'dishwasher',
        <ApplianceCard
          model={m.dishwasher}
          actions={actionsOf(
            'onPower',
            'onProgram',
            'onStart',
            'onPause',
            'onResume',
            'onStop',
            ...timer,
          )}
        />,
      )}
      {cell(
        'pet-feeder',
        <PetFeederCard
          model={m.petFeeder}
          actions={actionsOf(
            'onFeed',
            'onCancelFeed',
            'onCallPet',
            'onMarkRefilled',
            'onChildLock',
            'onLight',
            'onFeedSound',
            'onVolume',
          )}
        />,
      )}
      {cell('script', <ScriptCard model={m.script} actions={actionsOf('onRun', 'onStop')} />)}
      {cell(
        'automation',
        <AutomationCard model={m.automation} actions={actionsOf('onEnabled', 'onTrigger')} />,
      )}
    </>
  )
}
