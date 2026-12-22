/**
 * The unknown-state page of the device-card fixtures (planning#1465): a bound
 * device that reports no state keeps its commands. `?type=unknown` draws the
 * six scenes the way the connected cards draw them after the first-push wait;
 * `?type=unknown-before` is the "unavailable" card they replace.
 */
import type { ReactElement, ReactNode } from 'react'
import {
  AlarmCard,
  ClimateCard,
  CoverCard,
  EmptyState,
  LightCard,
  LockCard,
  RobotCard,
} from '@dominevo/ui-library'
import { AlertTriangle } from 'lucide-react'
import { unknownStateFixtures } from '../../../../packages/ui-library/src/composites/device-card/__fixtures__/unknown-state'

const noop = (): void => undefined

export const UNKNOWN_TYPES: ReadonlySet<string> = new Set(['unknown', 'unknown-before'])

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
