/** One of every tile, size and state, as plain data: what a picture and a spec are made of. */
import type { AlarmTileData } from '../AlarmTile'
import type { BaseTileData } from '../BaseTile'
import type { BlindsTileData } from '../BlindsTile'
import type { CameraTileData } from '../CameraTile'
import type { ClimateTileData } from '../ClimateTile'
import type { LightsTileData } from '../LightsTile'
import type { LockTileData } from '../LockTile'
import type { MediaTileData } from '../MediaTile'
import type { ScenesTileData } from '../ScenesTile'
import type { SliderTileData } from '../SliderTile'
import type { ValueTileData } from '../ValueTile'
import { BLOCK, ONE, SQUARE, TWO, WHOLE, WIDE } from './sizes'
import { stateFixtures } from './states'
import { type FixtureLanguage, wordsOf } from './words'

export type Fixture = { readonly id: string; readonly group: string } & (
  | { readonly kind: 'base'; readonly data: BaseTileData }
  | { readonly kind: 'lock'; readonly data: LockTileData }
  | { readonly kind: 'slider'; readonly data: SliderTileData }
  | { readonly kind: 'value'; readonly data: ValueTileData }
  | { readonly kind: 'climate'; readonly data: ClimateTileData }
  | { readonly kind: 'blinds'; readonly data: BlindsTileData }
  | { readonly kind: 'lights'; readonly data: LightsTileData }
  | { readonly kind: 'alarm'; readonly data: AlarmTileData }
  | { readonly kind: 'media'; readonly data: MediaTileData }
  | { readonly kind: 'scenes'; readonly data: ScenesTileData }
  | { readonly kind: 'camera'; readonly data: CameraTileData }
)

const SAMPLES = [19.8, 19.9, 20.1, 20.9, 20.8, 21.1, 21.9, 21.5, 21.4]
const OK = { status: 'ok' } as const

export function fixtures(language: FixtureLanguage): readonly Fixture[] {
  const t = wordsOf(language)
  const lamp = { ...OK, icon: 'lightbulb', tone: 'accent', name: t('sofa') } as const
  const level = { min: 0, max: 100, step: 1, dragLine: t('percent') } as const
  const lamps = [
    { id: 'sofa', name: t('sofa'), icon: 'lightbulb', lit: 'on', line: t('percent72') },
    { id: 'table', name: t('table'), icon: 'lightbulb', lit: 'dim', line: t('percent40') },
    { id: 'books', name: t('bookcase'), icon: 'lightbulb', lit: 'off', line: t('off') },
    { id: 'art', name: t('paintings'), icon: 'lightbulb', lit: 'off', line: t('off') },
  ] as const
  const lights: LightsTileData = {
    ...OK,
    size: BLOCK,
    title: t('lights'),
    summary: t('twoOn'),
    lamps,
  }
  const blind = { id: 'b', name: t('balcony'), open: 0.5, line: t('openHalf') }
  const street = { id: 's', name: t('street'), open: 0.1, line: t('openHalf') }
  const climate: ClimateTileData = {
    ...OK,
    size: SQUARE,
    title: t('climate'),
    value: t('degrees'),
    line: t('towards22'),
    current: 21.4,
    min: 10,
    max: 30,
    tone: 'heat',
    downLabel: t('down'),
    upLabel: t('up'),
  }
  const modes = (['disarmed', 'atHome', 'night', 'away', 'holiday', 'custom'] as const).map(
    (id) => ({ id, label: t(id), current: id === 'atHome' }),
  )
  const buttons = [
    { id: 'previous', icon: 'skip-back', label: t('previous') },
    { id: 'pause', icon: 'pause', label: t('pause') },
    { id: 'next', icon: 'skip-forward', label: t('next') },
  ]
  const media: MediaTileData = {
    ...OK,
    size: WIDE,
    name: t('music'),
    line: t('speaker'),
    icon: 'music',
    tone: 'info',
    buttons,
  }
  const camera: CameraTileData = {
    ...OK,
    size: BLOCK,
    deviceId: 1,
    name: t('terrace'),
    live: 'request',
    line: t('noPicture'),
    stateWords: { asleep: t('asleep'), unavailable: t('noPicture') },
  }
  const reading: ValueTileData = {
    ...OK,
    size: SQUARE,
    title: t('temperature'),
    value: t('degrees'),
    line: t('range'),
    samples: SAMPLES,
    trendLabel: t('trend'),
  }
  return [
    {
      group: 'light',
      id: 'one-on',
      kind: 'base',
      data: { ...lamp, size: ONE, line: t('percent72') },
    },
    {
      group: 'light',
      id: 'one-off',
      kind: 'base',
      data: { ...lamp, size: ONE, name: t('paintings'), line: t('off'), tone: 'neutral' },
    },
    {
      group: 'light',
      id: 'two',
      kind: 'slider',
      data: { ...lamp, ...level, size: TWO, value: 72, line: t('percent72') },
    },
    {
      group: 'light',
      id: 'four',
      kind: 'slider',
      data: { ...lamp, ...level, size: WIDE, value: 72, line: t('warmWhite') },
    },
    {
      group: 'light',
      id: 'long-one',
      kind: 'base',
      data: { ...lamp, size: ONE, name: t('long'), line: t('percent72') },
    },
    {
      group: 'light',
      id: 'long-two',
      kind: 'slider',
      data: { ...lamp, ...level, size: TWO, name: t('long'), value: 40, line: t('percent40') },
    },
    { group: 'group', id: 'lights', kind: 'lights', data: lights },
    {
      group: 'blind',
      id: 'blind-slider',
      kind: 'slider',
      data: {
        ...OK,
        ...level,
        size: TWO,
        name: t('balcony'),
        icon: 'blinds',
        tone: 'info',
        value: 50,
        line: t('openHalf'),
        dragLine: t('openSome'),
      },
    },
    {
      group: 'blind',
      id: 'blind-one',
      kind: 'blinds',
      data: { ...OK, size: SQUARE, title: t('blinds'), blinds: [blind] },
    },
    {
      group: 'blind',
      id: 'blind-two',
      kind: 'blinds',
      data: { ...OK, size: SQUARE, title: t('blinds'), blinds: [blind, street] },
    },
    { group: 'climate', id: 'heat', kind: 'climate', data: climate },
    {
      group: 'climate',
      id: 'cool',
      kind: 'climate',
      data: {
        ...climate,
        title: t('cooling'),
        value: t('cool'),
        line: t('towards23'),
        current: 25.1,
        tone: 'info',
      },
    },
    {
      group: 'lock',
      id: 'door',
      kind: 'lock',
      data: { ...OK, size: TWO, name: t('door'), line: t('closed'), icon: 'lock', tone: 'success' },
    },
    {
      group: 'lock',
      id: 'cellar',
      kind: 'lock',
      data: {
        ...OK,
        size: TWO,
        name: t('cellar'),
        line: t('opened'),
        icon: 'lock-open',
        tone: 'warning',
        solid: true,
      },
    },
    {
      group: 'lock',
      id: 'garage',
      kind: 'lock',
      data: {
        ...OK,
        size: TWO,
        name: t('garage'),
        line: t('hold'),
        icon: 'door-closed',
        tone: 'accent',
      },
    },
    {
      group: 'lock',
      id: 'garage-one',
      kind: 'lock',
      data: {
        ...OK,
        size: ONE,
        name: t('garage'),
        line: t('closed'),
        icon: 'door-closed',
        tone: 'neutral',
      },
    },
    {
      group: 'alarm',
      id: 'alarm',
      kind: 'alarm',
      data: { ...OK, size: BLOCK, title: t('alarm'), line: t('atHome'), modes },
    },
    {
      group: 'power',
      id: 'plug',
      kind: 'base',
      data: { ...OK, size: ONE, name: t('plug'), line: t('watts'), icon: 'plug', tone: 'accent' },
    },
    {
      group: 'power',
      id: 'fan-one',
      kind: 'base',
      data: { ...OK, size: ONE, name: t('fan'), line: t('off'), icon: 'fan', tone: 'neutral' },
    },
    {
      group: 'power',
      id: 'fan',
      kind: 'slider',
      data: {
        ...OK,
        size: TWO,
        name: t('fan'),
        line: t('speed3'),
        icon: 'fan',
        tone: 'info',
        value: 3,
        min: 0,
        max: 5,
        step: 1,
        dragLine: t('speed'),
      },
    },
    {
      group: 'power',
      id: 'scenes',
      kind: 'scenes',
      data: {
        ...OK,
        size: WIDE,
        scenes: [
          { id: 'c', label: t('cinema') },
          { id: 'd', label: t('dinner') },
          { id: 'n', label: t('night') },
        ],
        main: { id: 'c', label: t('runCinema'), icon: 'play' },
      },
    },
    { group: 'media', id: 'media', kind: 'media', data: media },
    {
      group: 'media',
      id: 'media-small',
      kind: 'media',
      data: { ...media, size: TWO, name: t('speakerShort'), line: t('playing') },
    },
    {
      group: 'media',
      id: 'volume',
      kind: 'slider',
      data: {
        ...OK,
        ...level,
        size: TWO,
        name: t('volume'),
        line: t('percent22'),
        icon: 'music',
        tone: 'info',
        value: 22,
      },
    },
    {
      group: 'sensor',
      id: 'humidity',
      kind: 'value',
      data: { ...OK, size: TWO, title: t('humidity'), value: '48%', line: t('usual') },
    },
    {
      group: 'sensor',
      id: 'window',
      kind: 'value',
      data: { ...OK, size: TWO, title: t('window'), value: t('openTwelve'), line: '', warns: true },
    },
    { group: 'sensor', id: 'temperature', kind: 'value', data: reading },
    {
      group: 'sensor',
      id: 'air',
      kind: 'value',
      data: {
        ...reading,
        title: t('air'),
        value: '612 ppm',
        line: t('good'),
        trendTone: 'success',
      },
    },
    {
      group: 'sensor',
      id: 'battery',
      kind: 'slider',
      data: {
        ...OK,
        ...level,
        size: TWO,
        name: t('battery'),
        line: t('charging'),
        icon: 'battery-charging',
        tone: 'info',
        value: 76,
        readOnly: true,
      },
    },
    { group: 'camera', id: 'camera', kind: 'camera', data: camera },
    {
      group: 'camera',
      id: 'camera-small',
      kind: 'camera',
      data: { ...camera, size: SQUARE, deviceId: 2, name: t('entrance') },
    },
    {
      group: 'camera',
      id: 'camera-big',
      kind: 'camera',
      data: { ...camera, size: WHOLE, deviceId: 3, name: t('garage'), live: 'never' },
    },
    ...stateFixtures(t, { lamp, level, lights, lamps, blind, street, climate, modes, camera }),
  ]
}
