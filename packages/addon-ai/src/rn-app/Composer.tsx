/**
 * Composer — the field and its button: Send, or Stop while an answer is being written; where photos can be added, a "+"
 * at its left and those about to be sent above it. On a computer Enter sends
 * and Shift+Enter breaks the line; where one types on glass Enter breaks the line.
 */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import {
  type KeyPressEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import type { ChatPhoto } from './chat-model.js'
import type { Note } from './chat-notes.js'
import { DraftPhotos } from './DraftPhotos.js'
import { CONTROL, ICON, MESSAGE_TEXT, SPACING, TYPOGRAPHY } from './tokens.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'

export interface ComposerProps {
  readonly draft: string
  /** Why the message was not sent. */
  readonly note: Note | null
  readonly writing: boolean
  /** Somebody can answer, and there is a text or a photo. */
  readonly canSend: boolean
  readonly onType: (text: string) => void
  readonly onSend: () => void
  readonly onStop: () => void
  readonly photos: readonly ChatPhoto[]
  /** One more photo is being made ready. */
  readonly adding: boolean
  /** `null`: no photo can be added here, and there is no button. */
  readonly onAdd: (() => void) | null
  readonly addDisabled: boolean
  readonly onRemovePhoto: (id: string) => void
}

function hasKeyboard(): boolean {
  return Platform.OS === 'web' && matchMedia('(hover: hover) and (pointer: fine)').matches
}

/** Enter alone, and not the Enter that ends the composition of a character. */
function isSend({ nativeEvent }: KeyPressEvent): boolean {
  const composing = nativeEvent.isComposing === true || nativeEvent.keyCode === 229
  return nativeEvent.key === 'Enter' && nativeEvent.shiftKey !== true && !composing
}

export function Composer(props: ComposerProps): React.JSX.Element {
  const { draft, note, writing, canSend, onType, onSend, onStop } = props
  const { photos, adding, onAdd, addDisabled, onRemovePhoto } = props
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  const [focused, setFocused] = useState(false)
  const web = Platform.OS === 'web'
  const rest = mode === 'dark' ? colors.neutralFill : colors.border
  const off = !writing && !canSend
  const onKeyPress = (event: KeyPressEvent): void => {
    if (!hasKeyboard() || !isSend(event)) return
    event.preventDefault()
    if (canSend && !writing) onSend()
  }
  return (
    <View style={styles.root}>
      {note === null ? null : (
        <Text testID="chat-notice" style={[styles.notice, { color: colors.foreground }]}>
          {sentence(text(note.key, { device, ...note.vars }))}
        </Text>
      )}
      <View
        style={[
          styles.box,
          {
            backgroundColor: colors.backgroundElevated,
            borderColor: focused ? colors.primary : rest,
          },
          onAdd !== null && styles.withAdd,
        ]}
      >
        {photos.length === 0 && !adding ? null : (
          <DraftPhotos photos={photos} adding={adding} onRemove={onRemovePhoto} />
        )}
        <View style={styles.line}>
          {onAdd === null ? null : (
            <Pressable
              testID="chat-add"
              accessibilityRole="button"
              accessibilityLabel={text('chat.photo.add')}
              accessibilityState={{ disabled: addDisabled }}
              disabled={addDisabled}
              hitSlop={(CONTROL.lg - CONTROL.md) / 2}
              onPress={onAdd}
              style={[styles.button, { backgroundColor: rest }, addDisabled && styles.off]}
            >
              <Icon name="plus" size={ICON.lg} color={colors.foreground} />
            </Pressable>
          )}
          <View style={styles.field}>
            {web ? (
              // A browser's field does not grow with its text: this unseen copy of it gives the height.
              <Text aria-hidden style={[styles.input, styles.mirror]}>{`${draft}\u200b`}</Text>
            ) : null}
            <TextInput
              testID="chat-input"
              accessibilityLabel={text('chat.placeholder')}
              multiline
              rows={web ? 1 : undefined}
              value={draft}
              placeholder={text('chat.placeholder')}
              placeholderTextColor={colors.foregroundMuted}
              onChangeText={onType}
              onKeyPress={onKeyPress}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              style={[styles.input, web && styles.over, { color: colors.foreground }]}
            />
          </View>
          <Pressable
            testID={writing ? 'chat-stop' : 'chat-send'}
            accessibilityRole="button"
            accessibilityLabel={text(writing ? 'chat.stop' : 'chat.send')}
            accessibilityState={{ disabled: off }}
            disabled={off}
            hitSlop={(CONTROL.lg - CONTROL.md) / 2}
            onPress={writing ? onStop : onSend}
            style={[styles.button, { backgroundColor: colors.primaryFill }, off && styles.off]}
          >
            {writing ? (
              <View style={[styles.square, { backgroundColor: colors.primaryOn }]} />
            ) : (
              <Icon name="arrow-up" size={ICON.lg} color={colors.primaryOn} />
            )}
          </Pressable>
        </View>
      </View>
    </View>
  )
}

const LINES = 6
const FIELD_PADDING = (CONTROL.md - MESSAGE_TEXT.lineHeight) / 2

const styles = StyleSheet.create({
  root: { gap: SPACING.md },
  notice: { fontSize: TYPOGRAPHY.size.md, lineHeight: TYPOGRAPHY.size.xl, textAlign: 'center' },
  box: {
    gap: SPACING.md,
    borderWidth: 1,
    borderRadius: SPACING['2xl'],
    padding: SPACING.md,
    paddingLeft: SPACING.xl,
  },
  // The button is as near to the edge as the one at the other end.
  withAdd: { paddingLeft: SPACING.md },
  line: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACING.md },
  field: { flex: 1 },
  input: {
    ...MESSAGE_TEXT,
    minHeight: CONTROL.md,
    maxHeight: LINES * MESSAGE_TEXT.lineHeight + 2 * FIELD_PADDING,
    paddingVertical: FIELD_PADDING,
    textAlignVertical: 'top',
    // A browser draws its own ring unless it has a style: the border of the box says where the keyboard is.
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  mirror: { opacity: 0, overflow: 'hidden' },
  over: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  button: {
    width: CONTROL.md,
    height: CONTROL.md,
    borderRadius: CONTROL.md / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  off: { opacity: 0.4 },
  square: { width: SPACING.lg, height: SPACING.lg, borderRadius: SPACING.xs },
})
