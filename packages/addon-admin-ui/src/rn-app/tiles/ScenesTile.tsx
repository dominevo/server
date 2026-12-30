/** Scenes by name in one line, with the one the page offers first as a round button. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook } from './look'
import { CornerMark, TOUCH } from './parts'
import { commandOf, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

const CHIP = 36
const RUN = 52

export interface SceneData {
  readonly id: string
  readonly label: string
}

export interface ScenesTileData extends TileState {
  readonly size: GridSize
  readonly scenes: readonly SceneData[]
  readonly main?: SceneData & { readonly icon: string }
}

interface ScenesTileProps extends Pick<TileActions, 'onAsk'> {
  readonly data: ScenesTileData
  readonly onRun?: (id: string) => void
}

export function ScenesTile({ data, onRun, onAsk }: ScenesTileProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const runOf = (id: string): (() => void) | undefined =>
    commandOf(data, onAsk, { kind: 'choose', id }, onRun && (() => onRun(id)))
  const main = data.main
  const runMain = main && runOf(main.id)
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
        }}
      >
        {/* scroll-inset-ok: a horizontal strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: spacing.md, alignItems: 'center' }}
        >
          {data.scenes.map((scene) => {
            const run = runOf(scene.id)
            return (
              <Pressable
                key={scene.id}
                accessibilityRole="button"
                accessibilityLabel={labelOf(scene.label, data.statusWord)}
                accessibilityState={{ disabled: !run }}
                disabled={!run}
                onPress={run}
                style={{ height: TOUCH, justifyContent: 'center', opacity: run ? 1 : 0.4 }}
              >
                <View
                  style={{
                    height: CHIP,
                    borderRadius: radius.pill,
                    backgroundColor: colors.surfaceHover,
                    paddingHorizontal: spacing.xl,
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.foreground,
                      fontSize: typography.size.md,
                      fontWeight: typography.weight.bold,
                    }}
                  >
                    {scene.label}
                  </Text>
                </View>
              </Pressable>
            )
          })}
        </ScrollView>
        {main ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labelOf(main.label, data.statusWord)}
            accessibilityState={{ disabled: !runMain }}
            disabled={!runMain}
            onPress={runMain}
            style={{
              width: RUN,
              height: RUN,
              borderRadius: radius.pill,
              backgroundColor: colors.primaryFill,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: runMain ? 1 : 0.4,
            }}
          >
            <Icon name={main.icon} size={24} color={colors.primaryOn} />
          </Pressable>
        ) : null}
      </View>
      <CornerMark state={data} />
    </TileBox>
  )
}
