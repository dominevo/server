/** The small pieces tiles share: the two lines of words, the head of a large tile, what trails a row. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import {
  type AccessibilityActionEvent,
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native'
import { useTileLook } from './look'
import type { TileActions, TileState } from './types'

interface TitleRowProps {
  readonly title: string
  /** Said at the far end of the head. */
  readonly note?: string
  readonly noteColor?: string
  /** A command on its way or not answered is marked beside the note. */
  readonly state?: TileState
}

export function TitleRow({ title, note, noteColor, state }: TitleRowProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const words = { fontSize: typography.size.md, fontWeight: typography.weight.medium }
  const marked = state?.alarmed ? 'alarmed-words' : undefined
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <Text
        testID={marked}
        numberOfLines={1}
        style={{
          ...words,
          color: state?.alarmed ? colors.danger : colors.foregroundMuted,
          flexShrink: 1,
        }}
      >
        {title}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        {note === undefined ? null : (
          <Text
            testID={marked}
            numberOfLines={1}
            style={{
              ...words,
              color: state?.alarmed ? colors.danger : (noteColor ?? colors.foregroundMuted),
            }}
          >
            {note}
          </Text>
        )}
        {state ? <StatusMark state={state} /> : null}
      </View>
    </View>
  )
}

const MARK = 16
/** The least a finger needs; a tile cuts what hangs out of it, so a `hitSlop` would not do. */
export const TOUCH = 44

interface SmallButtonProps {
  readonly label: string
  readonly onPress: () => void
}

interface MarkProps {
  readonly state: TileState
}

/** What a command is doing, where there are no words for it: on its way, refused, unknown. */
export function StatusMark({ state }: MarkProps): ReactElement | null {
  const { colors } = useTileLook()
  const { status } = state
  if (status !== 'running' && status !== 'failed' && status !== 'unsure') return null
  return (
    <View testID={`mark-${status}`}>
      {status === 'running' ? (
        <ActivityIndicator color={colors.foregroundMuted} />
      ) : (
        <Icon
          name={status === 'failed' ? 'circle-alert' : 'circle-question-mark'}
          size={MARK}
          color={status === 'failed' ? colors.danger : colors.warning}
        />
      )}
    </View>
  )
}

/** The mark in the corner of a tile that has no head to put it in. */
export function CornerMark({ state }: MarkProps): ReactElement {
  const { spacing } = useTileLook()
  return (
    <View
      style={{
        position: 'absolute',
        top: spacing.sm,
        right: spacing.sm,
        pointerEvents: 'none',
      }}
    >
      <StatusMark state={state} />
    </View>
  )
}

/** A word to press inside a tile: retry, check again. 44 points high around the drawn pill. */
export function SmallButton({ label, onPress }: SmallButtonProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center' }}
    >
      <View
        style={{
          backgroundColor: colors.surfaceHover,
          borderRadius: radius.pill,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            color: colors.foreground,
            fontSize: typography.size.sm,
            fontWeight: typography.weight.bold,
          }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  )
}

/** Whether something stands at the end of a row for this state. */
export const hasTrail = ({ status }: TileState): boolean =>
  status === 'running' || status === 'failed' || status === 'unsure'

interface TrailingProps {
  readonly state: TileState
  readonly retryLabel?: string
  readonly onRetry?: () => void
  readonly onAsk?: TileActions['onAsk']
}

/** Trying again where the tile asks first is asked too: a lock is never commanded at a press. */
export function Trailing({
  state,
  retryLabel,
  onRetry,
  onAsk,
}: TrailingProps): ReactElement | null {
  const again = state.asks === true ? onAsk && (() => onAsk({ kind: 'press' })) : onRetry
  const offered = state.status !== 'running' && state.readOnly !== true && state.stale !== true
  if (offered && retryLabel !== undefined && again) {
    return <SmallButton label={retryLabel} onPress={again} />
  }
  return <StatusMark state={state} />
}

/** The long press as an action a screen reader can find. */
export const openerActions = (onOpen: (() => void) | undefined, label: string | undefined) =>
  onOpen && label !== undefined
    ? {
        accessibilityActions: [{ name: 'open', label }],
        onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) => {
          if (nativeEvent.actionName === 'open') onOpen()
        },
      }
    : undefined
