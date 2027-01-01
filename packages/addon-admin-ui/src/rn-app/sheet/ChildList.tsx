/**
 * The other children of a container, or the devices of a group: each with its name and state, and its own switch or level. A
 * press on the name opens it. Every command goes through the commander, which asks for a lock, a way
 * in and an alarm by their names.
 */
import type { DeviceTile } from '@dominevo/types'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { localNumbers } from '../../dashboards/model/tenths'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { levelAsk, mainAsk, onlyLooked } from '../commands/offered'
import type { Commander } from '../commands/use-commander'
import { Button } from '../kit-parts'
import { levelOf } from '../map/level'
import { TOUCH } from '../tiles/parts'
import { useWords } from '../words'
import { PowerKey } from './PowerKey'
import { SheetLevel } from './SheetLevel'
import type { ChildTile, Unlisted } from './use-sheet-children'

interface ChildListProps {
  readonly listed: readonly ChildTile[]
  readonly unlisted: Unlisted
  /** What they are to the device of the sheet. */
  readonly kind: 'children' | 'members'
  readonly commander: Commander
  /** No command may leave: the hub is away or the values are from before. */
  readonly blocked: boolean
  readonly language: string
  readonly onEnter: (deviceId: number) => void
}

interface ChildRowProps extends Omit<ChildListProps, 'listed' | 'unlisted' | 'kind'>, ChildTile {}

const isPowerAsk = ({ command }: TileAsk): boolean =>
  command.via === 'run' && (command.action === 'turnOn' || command.action === 'turnOff')

/** Its own switch or level, else its main button. The commander asks where asking is due. */
function Control(props: ChildRowProps): ReactElement | null {
  const { deviceId, tile, commander, blocked, language } = props
  if (tile.state === 'offline' || onlyLooked(tile)) return null
  const waiting = commander.outcomes.get(deviceId)?.status
  const disabled = blocked || waiting === 'running' || waiting === 'unsure'
  const ask = (given: TileAsk): void => commander.ask(deviceId, given)
  const main = mainAsk(tile)
  // A code is typed on the pad of its own sheet.
  if (main?.needsInput === true) return null
  if (main && isPowerAsk(main)) {
    return (
      <PowerKey
        label={`${tile.name}: ${main.label}`}
        lit={tile.lit === true}
        disabled={disabled}
        onPress={() => ask(main)}
      />
    )
  }
  const level = levelAsk(tile)
  if (level) {
    return (
      <View style={{ width: '100%' }}>
        <SheetLevel
          bare
          label={tile.name}
          value={levelOf(tile) ?? null}
          min={0}
          max={100}
          step={1}
          tall={false}
          disabled={disabled}
          waiting={waiting === 'running'}
          words={(value) => (value === null ? '—' : localNumbers(`${value}%`, language))}
          onSet={(value) => ask(level(value))}
        />
      </View>
    )
  }
  if (!main) return null
  return (
    <Button label={main.label} kind="secondary" disabled={disabled} onPress={() => ask(main)} />
  )
}

/** What it is now, and its reading where it has one. */
function stateOf(tile: DeviceTile, language: string): string {
  const said = [tile.stateText.text, tile.state === 'offline' ? '' : (tile.value?.text ?? '')]
  return [...new Set(said.filter((one) => one !== '' && one !== '—'))]
    .map((one) => localNumbers(one, language))
    .join(' · ')
}

function ChildRow(props: ChildRowProps): ReactElement {
  const { deviceId, tile, language, onEnter } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const state = stateOf(tile, language) || text('dashboardsApp.tile.unknown')
  return (
    <View
      testID={`child-${deviceId}`}
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${tile.name}, ${state}`}
        onPress={() => onEnter(deviceId)}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: TOUCH,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
        }}
      >
        <Icon
          name={tile.state === 'offline' ? 'wifi-off' : tile.icon}
          size={typography.size.xl}
          color={colors.foregroundMuted}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              color: colors.foreground,
              fontSize: typography.size.md,
              fontWeight: typography.weight.bold,
            }}
          >
            {tile.name}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
            {state}
          </Text>
        </View>
      </Pressable>
      <Control {...props} />
    </View>
  )
}

export function ChildList(props: ChildListProps): ReactElement | null {
  const { listed, unlisted, kind, ...rest } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const { pending, failed } = unlisted
  if (listed.length + pending + failed === 0) return null
  const line = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  return (
    <View style={{ alignSelf: 'stretch', gap: spacing.md }}>
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foregroundMuted,
          fontSize: typography.size.sm,
          fontWeight: typography.weight.bold,
        }}
      >
        {text(`dashboardsApp.sheet.${kind}`)}
      </Text>
      {listed.map((one) => (
        <ChildRow key={one.deviceId} {...one} {...rest} />
      ))}
      {pending > 0 ? (
        <Text style={line}>{text('dashboardsApp.sheet.stillReading', { count: pending })}</Text>
      ) : null}
      {failed > 0 ? (
        <Text style={line}>{text('dashboardsApp.sheet.notRead', { count: failed })}</Text>
      ) : null}
    </View>
  )
}
