/** The fixtures of the six states a tile can be in besides answering. */
import type { AlarmTileData } from '../AlarmTile'
import type { BaseTileData } from '../BaseTile'
import type { BlindsTileData } from '../BlindsTile'
import type { CameraTileData } from '../CameraTile'
import type { ClimateTileData } from '../ClimateTile'
import type { LightsTileData } from '../LightsTile'
import type { SliderTileData } from '../SliderTile'
import type { Fixture } from './fixtures'
import { BLOCK, ONE, SQUARE, TWO, WIDE } from './sizes'
import type { wordsOf } from './words'

/** What the states are made of: the answering tiles they are variants of. */
export interface StateBases {
  readonly lamp: Pick<BaseTileData, 'status' | 'icon' | 'tone' | 'name'>
  readonly level: Pick<SliderTileData, 'min' | 'max' | 'step' | 'dragLine'>
  readonly lights: LightsTileData
  readonly lamps: LightsTileData['lamps']
  readonly blind: BlindsTileData['blinds'][number]
  readonly street: BlindsTileData['blinds'][number]
  readonly climate: ClimateTileData
  readonly modes: AlarmTileData['modes']
  readonly camera: CameraTileData
}

const OK = { status: 'ok' } as const
export function stateFixtures(
  t: ReturnType<typeof wordsOf>,
  bases: StateBases,
): readonly Fixture[] {
  const { lamp, level, lights, lamps, blind, street, climate, modes, camera } = bases
  return [
    {
      group: 'states',
      id: 'offline',
      kind: 'base',
      data: {
        size: WIDE,
        status: 'offline',
        name: t('notAnswering'),
        line: t('lastAt'),
        icon: 'wifi-off',
        tone: 'accent',
      },
    },
    {
      group: 'states',
      id: 'failed',
      kind: 'base',
      data: {
        size: WIDE,
        status: 'failed',
        name: t('noAnswer'),
        line: t('stayedOff'),
        icon: 'lightbulb',
        tone: 'accent',
        retryLabel: t('retry'),
      },
    },
    {
      group: 'states',
      id: 'unsure',
      kind: 'base',
      data: {
        size: WIDE,
        status: 'unsure',
        name: t('unsureName'),
        line: t('unsure'),
        icon: 'door-open',
        tone: 'accent',
        retryLabel: t('check'),
      },
    },
    {
      group: 'states',
      id: 'running',
      kind: 'base',
      data: {
        size: TWO,
        status: 'running',
        name: t('balcony'),
        line: t('rising'),
        icon: 'blinds',
        tone: 'info',
      },
    },
    {
      group: 'states',
      id: 'unknown',
      kind: 'base',
      data: {
        size: TWO,
        status: 'unknown',
        name: t('study'),
        line: t('unknown'),
        icon: 'thermometer',
        tone: 'heat',
      },
    },
    {
      group: 'states',
      id: 'unknown-slider',
      kind: 'slider',
      data: {
        ...level,
        size: TWO,
        status: 'unknown',
        name: t('sofa'),
        line: t('unknown'),
        icon: 'lightbulb',
        tone: 'accent',
        value: 40,
      },
    },
    {
      group: 'states',
      id: 'unknown-value',
      kind: 'value',
      data: {
        size: TWO,
        status: 'unknown',
        title: t('humidity'),
        value: '48%',
        line: t('unknown'),
      },
    },
    {
      group: 'states',
      id: 'unknown-one',
      kind: 'base',
      data: {
        size: ONE,
        status: 'unknown',
        name: t('plug'),
        line: t('unknown'),
        icon: 'plug',
        tone: 'accent',
      },
    },
    {
      group: 'states',
      id: 'offline-one',
      kind: 'base',
      data: {
        size: ONE,
        status: 'offline',
        name: t('fan'),
        line: t('silent'),
        icon: 'wifi-off',
        tone: 'info',
      },
    },
    {
      group: 'states',
      id: 'readonly',
      kind: 'slider',
      data: { ...lamp, ...level, size: TWO, value: 40, line: t('viewOnly'), readOnly: true },
    },
    {
      group: 'states',
      id: 'stale-climate',
      kind: 'climate',
      data: { ...climate, stale: true, statusWord: t('old') },
    },
    {
      group: 'states',
      id: 'stale-blinds',
      kind: 'blinds',
      data: {
        ...OK,
        size: SQUARE,
        title: t('blinds'),
        stale: true,
        statusWord: t('old'),
        blinds: [blind, street],
      },
    },
    {
      group: 'states',
      id: 'unknown-climate',
      kind: 'climate',
      data: { ...climate, status: 'unknown', line: t('unknown') },
    },
    {
      group: 'states',
      id: 'unknown-blinds',
      kind: 'blinds',
      data: {
        size: SQUARE,
        status: 'unknown',
        title: t('blinds'),
        blinds: [{ ...blind, line: t('unknown') }],
      },
    },
    {
      group: 'states',
      id: 'unknown-lights',
      kind: 'lights',
      data: {
        ...lights,
        status: 'unknown',
        summary: '',
        lamps: lamps.map((one) => ({ ...one, lit: 'unknown', line: t('unknown') })),
      },
    },
    {
      group: 'states',
      id: 'unknown-alarm',
      kind: 'alarm',
      data: { size: BLOCK, status: 'unknown', title: t('alarm'), line: t('unknown'), modes },
    },
    {
      group: 'states',
      id: 'offline-camera',
      kind: 'camera',
      data: { ...camera, size: SQUARE, status: 'offline' },
    },
  ]
}
