/** One key of a remote-style tile: 44 points to touch around what is drawn. It never opens anything. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { type KeyRests, rests } from '../../dashboards/model/quick-keys'
import { useTileLook } from './look'
import { TOUCH } from './parts'

/** `inert`: nothing leaves, the values are old or something lies over the page. */
export interface KeyPresses extends KeyRests {
  readonly down: (role: string) => void
  readonly up: (role: string) => void
  readonly tap: (role: string) => void
}

export interface QuickKeyProps {
  readonly role: string
  readonly label: string
  readonly keys: KeyPresses
  /** A key of the icon catalogue; without one, `word` is written. */
  readonly icon?: string
  readonly word?: string
  /** The side of the box drawn behind it; none where the group it stands in draws one. */
  readonly face?: { readonly side: number; readonly round: boolean }
  /** It takes the room it is given, as an end of a rocker. */
  readonly grow?: boolean
}

const GLYPH = 20

export function QuickKey(props: QuickKeyProps): ReactElement {
  const { role, label, keys, icon, word, face, grow } = props
  const { colors, radius, typography } = useTileLook()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: rests(keys, role) }}
      disabled={rests(keys, role)}
      onPressIn={() => keys.down(role)}
      onPressOut={() => keys.up(role)}
      onPress={() => keys.tap(role)}
      style={{
        ...(grow === true && { flex: 1, alignSelf: 'stretch' }),
        minWidth: TOUCH,
        minHeight: TOUCH,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          ...(face && {
            width: face.side,
            height: face.side,
            borderRadius: face.round ? radius.pill : radius.lg,
            backgroundColor: colors.surfaceHover,
          }),
        }}
      >
        {icon === undefined ? (
          <Text
            style={{
              color: colors.foreground,
              fontSize: typography.size.md,
              fontWeight: typography.weight.bold,
            }}
          >
            {word}
          </Text>
        ) : (
          <Icon name={icon} size={GLYPH} color={colors.foreground} />
        )}
      </View>
    </Pressable>
  )
}
