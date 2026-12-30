/**
 * Every fixture on a grid of four columns, three such grids side by side where there is the width. It
 * is mounted by a development harness only and is not in the app's bundle.
 */
import { type ReactElement, useState } from 'react'
import { ScrollView, useWindowDimensions, View } from 'react-native'
import { AlarmTile } from '../AlarmTile'
import { BaseTile } from '../BaseTile'
import { BlindsTile } from '../BlindsTile'
import { CameraTile } from '../CameraTile'
import { ClimateTile } from '../ClimateTile'
import { GRID_GAP, tileWidth } from '../grid'
import { LightsTile } from '../LightsTile'
import { LockTile } from '../LockTile'
import { useTileLook } from '../look'
import { MediaTile } from '../MediaTile'
import { ScenesTile } from '../ScenesTile'
import { SliderTile } from '../SliderTile'
import type { TileAsk } from '../types'
import { ValueTile } from '../ValueTile'
import { type Fixture, fixtures } from './fixtures'
import { KIT_WIDE_FROM } from './layout'
import type { FixtureLanguage } from './words'

/** What a press or a release did, for who is trying the screen. */
export type FixtureReport = (what: string) => void

interface TileProps {
  readonly one: Fixture
  readonly report: FixtureReport
}

function Tile({ one, report }: TileProps): ReactElement {
  const say = (what: string) => () => report(`${one.id} ${what}`)
  const ask = (asked: TileAsk) => report(`${one.id} ask ${asked.kind}`)
  const open = say('open')
  switch (one.kind) {
    case 'base':
      return (
        <BaseTile
          data={one.data}
          onPress={say('press')}
          onLongPress={open}
          onRetry={say('retry')}
          onAsk={ask}
        />
      )
    case 'lock':
      return <LockTile data={one.data} onAsk={ask} onLongPress={open} />
    case 'slider':
      return (
        <SliderTile
          data={one.data}
          onSet={(value) => report(`${one.id} set ${value}`)}
          onPress={say('press')}
          onLongPress={open}
          onAsk={ask}
        />
      )
    case 'value':
      return <ValueTile data={one.data} onPress={say('press')} />
    case 'climate':
      return (
        <ClimateTile
          data={one.data}
          onStep={(by) => report(`${one.id} step ${by}`)}
          onAsk={ask}
          onLongPress={open}
        />
      )
    case 'blinds':
      return <BlindsTile data={one.data} onOpen={open} />
    case 'lights':
      return (
        <LightsTile
          data={one.data}
          onToggle={(id) => report(`${one.id} toggle ${id}`)}
          onOpen={open}
          onAsk={ask}
        />
      )
    case 'alarm':
      return <AlarmTile data={one.data} onAsk={ask} />
    case 'media':
      return (
        <MediaTile
          data={one.data}
          onButton={(id) => report(`${one.id} button ${id}`)}
          onLongPress={open}
          onAsk={ask}
        />
      )
    case 'scenes':
      return (
        <ScenesTile data={one.data} onRun={(id) => report(`${one.id} run ${id}`)} onAsk={ask} />
      )
    case 'camera':
      return <CameraTile data={one.data} onLongPress={open} />
  }
}

interface FixtureScreenProps {
  readonly language: FixtureLanguage
  readonly groups?: readonly string[]
  readonly report?: FixtureReport
}

export function FixtureScreen({ language, groups, report }: FixtureScreenProps): ReactElement {
  const { pageColor, spacing } = useTileLook()
  const { width } = useWindowDimensions()
  const [said, setSaid] = useState<readonly string[]>([])
  const columns = width >= KIT_WIDE_FROM ? 3 : 1
  const gridWidth = (width - spacing.xl * (columns + 1)) / columns
  const shown = fixtures(language).filter((one) => !groups || groups.includes(one.group))
  const note: FixtureReport = report ?? ((what) => setSaid([...said, what]))
  return (
    // scroll-inset-ok: a development harness screen, never mounted by the app
    <ScrollView
      style={{ flex: 1, backgroundColor: pageColor }}
      contentContainerStyle={{ padding: spacing.xl }}
      testID="fixtures"
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP }}>
        {shown.map((one) => (
          <View
            key={one.id}
            testID={`fixture-${one.id}`}
            style={{ width: tileWidth(one.data.size, gridWidth) }}
          >
            <Tile one={one} report={note} />
          </View>
        ))}
      </View>
    </ScrollView>
  )
}
