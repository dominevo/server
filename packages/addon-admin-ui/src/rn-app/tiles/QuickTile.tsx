/**
 * A player in the remote style, by the room it has: the plain tile; with its power beside it; with
 * volume and power; two rockers under its name; or the arrows with everything else. A press on what
 * is not a key opens the whole remote, and a key that is not there leaves no hole.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement, ReactNode } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import {
  drawsKeys,
  type KeyRests,
  type QuickForm,
  type QuickKeySet,
  type Rocker,
} from '../../dashboards/model/quick-keys'
import { BaseTile, type BaseTileData } from './BaseTile'
import { useTileLook } from './look'
import { openerActions, TitleRow, TOUCH } from './parts'
import { type KeyPresses, QuickKey } from './QuickKey'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions } from './types'

/** The words of the keys, by role, with those written on a rocker. */
export type QuickWords = Readonly<Record<string, string>>

export interface QuickTileData extends BaseTileData {
  readonly deviceId: number
  readonly form: QuickForm
  readonly keys: QuickKeySet
  /** The keys that may not send, by what is known of the player. */
  readonly rests: KeyRests
  readonly words: QuickWords
}

interface QuickTileProps extends Pick<TileActions, 'onPress' | 'onLongPress' | 'openLabel'> {
  readonly data: QuickTileData
  readonly keys: KeyPresses
}

interface PartProps extends QuickTileProps {
  /** The presses of the keys, inert also where this tile says no key may send. */
  readonly keys: KeyPresses
}

/** The side of the box drawn behind a key that stands alone. */
const FACE = 40
const OK_SIDE = 52
const DISC = 144
const DISC_NARROW = 132
/** Under this width of the screen the pad draws closer together. */
const NARROW = 360
const MARK = 20
/** A rocker is no taller than this, however tall its tile: its ends stay one thumb apart. */
const ROCKER_MAX = 148

const POWER = 'power'

function useLabel({ name, words }: QuickTileData): (role: string) => string {
  return (role) => `${name}: ${words[role] ?? role}`
}

/** The keys of one line: volume down, volume up, power. */
function Line({ data, keys }: PartProps): ReactElement {
  const { spacing } = useTileLook()
  const label = useLabel(data)
  const { volume, power } = data.keys
  const face = { side: FACE, round: data.size.w < 4 }
  return (
    <View style={{ flexDirection: 'row', gap: spacing.xs, paddingRight: spacing.sm }}>
      {volume.down === undefined ? null : (
        <QuickKey
          role={volume.down}
          label={label(volume.down)}
          icon="minus"
          keys={keys}
          face={face}
        />
      )}
      {volume.up === undefined ? null : (
        <QuickKey role={volume.up} label={label(volume.up)} icon="plus" keys={keys} face={face} />
      )}
      {power === undefined ? null : (
        <QuickKey role={power} label={label(power)} icon={POWER} keys={keys} face={face} />
      )}
    </View>
  )
}

interface RockerProps {
  readonly data: QuickTileData
  readonly rocker: Rocker
  /** The role of the word written in its middle. */
  readonly of: 'volume' | 'channel'
  readonly keys: KeyPresses
  readonly width?: number
}

const ENDS = {
  volume: { up: 'plus', down: 'minus' },
  channel: { up: 'chevron-up', down: 'chevron-down' },
} as const

/** Up, the word, down: one column. */
function RockerKey({ data, rocker, of, keys, width }: RockerProps): ReactElement | null {
  const { colors, radius, typography } = useTileLook()
  const label = useLabel(data)
  const { up, down } = rocker
  if (up === undefined && down === undefined) return null
  return (
    <View
      testID={`rocker-${of}`}
      style={{
        ...(width === undefined ? { flex: 1 } : { width }),
        height: '100%',
        maxHeight: ROCKER_MAX,
        alignItems: 'center',
        justifyContent: 'space-between',
        borderRadius: radius.lg,
        backgroundColor: colors.surfaceHover,
      }}
    >
      {up === undefined ? null : (
        <QuickKey role={up} label={label(up)} icon={ENDS[of].up} keys={keys} grow />
      )}
      <Text
        style={{
          color: colors.foregroundMuted,
          fontSize: typography.size.xs,
          fontWeight: typography.weight.bold,
        }}
      >
        {data.words[of]}
      </Text>
      {down === undefined ? null : (
        <QuickKey role={down} label={label(down)} icon={ENDS[of].down} keys={keys} grow />
      )}
    </View>
  )
}

/** What opens the whole remote, under its name. */
function Head({ data, onPress, onLongPress, openLabel }: QuickTileProps): ReactElement {
  const { colors, spacing } = useTileLook()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={labelOf(data.name, data.line, data.statusWord)}
      onPress={onPress}
      onLongPress={onLongPress}
      {...openerActions(onLongPress, openLabel)}
      style={{
        minHeight: TOUCH,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <TitleRow title={data.name} state={data} />
      </View>
      <View>
        <Icon
          name={data.status === 'offline' ? 'wifi-off' : data.icon}
          size={MARK}
          color={colors.foregroundMuted}
        />
      </View>
    </Pressable>
  )
}

function Rockers(props: PartProps): ReactElement {
  const { data, keys } = props
  const { spacing } = useTileLook()
  return (
    <>
      <Head {...props} />
      <View
        testID="rockers"
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          paddingHorizontal: spacing.lg,
          paddingBottom: spacing.lg,
          opacity: data.stale === true || data.status === 'offline' ? 0.55 : 1,
        }}
      >
        <RockerKey data={data} rocker={data.keys.volume} of="volume" keys={keys} />
        <RockerKey data={data} rocker={data.keys.channel} of="channel" keys={keys} />
      </View>
    </>
  )
}

const PLACE = {
  up: { top: 0, icon: 'chevron-up' },
  down: { bottom: 0, icon: 'chevron-down' },
  left: { left: 0, icon: 'chevron-left' },
  right: { right: 0, icon: 'chevron-right' },
} as const

/** The arrows around OK, each at its own side of a disc. */
function Disc({ data, keys, side }: PartProps & { readonly side: number }): ReactElement {
  const { colors, radius, tileColor } = useTileLook()
  const label = useLabel(data)
  const middle = (side - TOUCH) / 2
  const centre = (side - OK_SIDE) / 2
  return (
    <View
      style={{
        width: side,
        height: side,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceHover,
      }}
    >
      {data.keys.arrows.map((role) => {
        if (role === 'ok') {
          return (
            <View
              key={role}
              style={{
                position: 'absolute',
                top: centre,
                left: centre,
                width: OK_SIDE,
                height: OK_SIDE,
                borderRadius: radius.pill,
                backgroundColor: tileColor,
              }}
            >
              <QuickKey role={role} label={label(role)} word={data.words[role]} keys={keys} grow />
            </View>
          )
        }
        const { icon, ...edge } = PLACE[role]
        const across = 'top' in edge || 'bottom' in edge ? { left: middle } : { top: middle }
        return (
          <View key={role} style={{ position: 'absolute', ...edge, ...across }}>
            <QuickKey role={role} label={label(role)} icon={icon} keys={keys} />
          </View>
        )
      })}
    </View>
  )
}

/** The arrows, a column with the whole remote, power and home, and the two rockers. */
function Pad(props: PartProps): ReactElement {
  const { data, keys, onPress, onLongPress, openLabel } = props
  const { colors, radius, spacing } = useTileLook()
  const label = useLabel(data)
  const narrow = useWindowDimensions().width < NARROW
  const { arrows, power, home, volume, channel } = data.keys
  const disc = arrows.length === 0 ? null : <Disc {...props} side={narrow ? DISC_NARROW : DISC} />
  const flat = (node: ReactNode): ReactNode => (
    <View
      style={{
        alignSelf: 'stretch',
        borderRadius: radius.lg,
        backgroundColor: colors.surfaceHover,
      }}
    >
      {node}
    </View>
  )
  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: narrow ? spacing.xs : spacing.md,
        padding: narrow ? spacing.sm : spacing.lg,
        opacity: data.stale === true || data.status === 'offline' ? 0.55 : 1,
      }}
    >
      {disc}
      <View style={{ flex: 1, alignSelf: 'stretch', justifyContent: 'center', gap: spacing.md }}>
        {flat(
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labelOf(data.name, data.line, data.statusWord)}
            onPress={onPress}
            onLongPress={onLongPress}
            {...openerActions(onLongPress, openLabel)}
            style={{ minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon
              name={data.status === 'offline' ? 'wifi-off' : 'gamepad-2'}
              size={MARK}
              color={colors.foreground}
            />
          </Pressable>,
        )}
        {power === undefined
          ? null
          : flat(<QuickKey role={power} label={label(power)} icon={POWER} keys={keys} grow />)}
        {home === undefined
          ? null
          : flat(<QuickKey role={home} label={label(home)} icon="house" keys={keys} grow />)}
      </View>
      <RockerKey
        data={data}
        rocker={volume}
        of="volume"
        keys={keys}
        {...(disc && { width: TOUCH })}
      />
      <RockerKey
        data={data}
        rocker={channel}
        of="channel"
        keys={keys}
        {...(disc && { width: TOUCH })}
      />
    </View>
  )
}

export function QuickTile(props: QuickTileProps): ReactElement {
  const { data, keys, onPress, onLongPress, openLabel } = props
  const open = { onPress, onLongPress, openLabel, opens: true }
  if (!drawsKeys(data.keys)) return <BaseTile data={data} {...open} />
  const part = { ...props, keys }
  if (data.form === 'power' || data.form === 'row') {
    return <BaseTile data={data} {...open} trailing={<Line {...part} />} />
  }
  return (
    <TileBox size={data.size}>
      {data.form === 'rockers' ? <Rockers {...part} /> : <Pad {...part} />}
    </TileBox>
  )
}
