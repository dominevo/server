/** Who is of the house: a round initial for each person, where they are beside it. */
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { toneLook, useTileLook } from './look'
import { openerActions, TOUCH } from './parts'
import { TileBox } from './TileBox'
import type { TileState, TileTone } from './types'

const CIRCLE = 40
/** A letter in a circle grows only as far as the circle holds it. */
const INITIAL_SCALE = 1.2

export interface PersonData {
  readonly key: string
  readonly deviceId: number
  readonly initial: string
  readonly place: string
  readonly tone: TileTone
  /** Nobody knows where they are. */
  readonly unsure?: boolean
  readonly spoken: string
}

export interface PeopleTileData extends TileState {
  readonly size: GridSize
  readonly people: readonly PersonData[]
}

interface PeopleTileProps {
  readonly data: PeopleTileData
  readonly onPress: (deviceId: number) => void
  readonly onLongPress: (deviceId: number) => void
  readonly openLabel: string
}

function Initial({ person }: { readonly person: PersonData }): ReactElement {
  const { colors, radius, typography } = useTileLook()
  const look = toneLook(colors, person.tone)
  return (
    <View style={{ width: CIRCLE, height: CIRCLE, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: CIRCLE,
          height: CIRCLE,
          borderRadius: radius.pill,
          ...(person.unsure === true
            ? { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.foregroundSubtle }
            : { backgroundColor: look.fill, opacity: look.strength }),
        }}
      />
      <Text
        testID="person-initial"
        maxFontSizeMultiplier={INITIAL_SCALE}
        style={{
          color: look.ink,
          fontSize: typography.size.md,
          fontWeight: typography.weight.bold,
        }}
      >
        {person.initial}
      </Text>
    </View>
  )
}

export function PeopleTile({
  data,
  onPress,
  onLongPress,
  openLabel,
}: PeopleTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  // In fewer than three cells there is room for the circles alone; the words are still read aloud.
  const named = data.size.w > 2
  return (
    <TileBox size={data.size}>
      {/* scroll-inset-ok: a line bounded by its tile */}
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.lg,
          paddingHorizontal: spacing.lg,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {data.people.map((person) => (
          <Pressable
            key={person.key}
            accessibilityRole="button"
            accessibilityLabel={person.spoken}
            onPress={() => onPress(person.deviceId)}
            onLongPress={() => onLongPress(person.deviceId)}
            {...openerActions(() => onLongPress(person.deviceId), openLabel)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              minHeight: TOUCH,
              minWidth: TOUCH,
            }}
          >
            <Initial person={person} />
            {named ? (
              <Text
                numberOfLines={1}
                style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
              >
                {person.place}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </TileBox>
  )
}
