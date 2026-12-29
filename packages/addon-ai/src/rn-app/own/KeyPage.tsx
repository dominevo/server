/**
 * KeyPage — where a key is typed: for a new account, or in place of the one of an account. The key is only in the state
 * of the page that holds this one, never written anywhere, and gone with it.
 */
import { Icon, Section, useKitTheme } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Button, Row } from '../kit-parts.js'
import { NoteBox } from '../NoteBox.js'
import { SettingsPage } from '../SettingsPage.js'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import type { OwnRefusal, OwnService } from './own-accounts.js'
import { refusalText } from './own-words.js'
import { useOpenSite } from './use-open-site.js'

interface KeyFieldProps {
  readonly value: string
  readonly error: string | null
  readonly disabled: boolean
  readonly onChange: (value: string) => void
}

function KeyField({ value, error, disabled, onChange }: KeyFieldProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const [shown, setShown] = useState(false)
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.foreground }]}>{text('chat.own.key.label')}</Text>
      <View
        style={[
          styles.box,
          {
            backgroundColor: colors.surface,
            borderColor: error === null ? colors.border : colors.danger,
          },
        ]}
      >
        <TextInput
          testID="chat-own-key"
          accessibilityLabel={text('chat.own.key.label')}
          value={value}
          onChangeText={onChange}
          placeholder={text('chat.own.key.paste')}
          placeholderTextColor={colors.foregroundMuted}
          secureTextEntry={!shown}
          editable={!disabled}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          textContentType="none"
          style={[styles.input, { color: colors.foreground }]}
        />
        <Pressable
          testID="chat-own-key-show"
          accessibilityRole="button"
          accessibilityLabel={text(shown ? 'chat.own.key.hide' : 'chat.own.key.show')}
          hitSlop={SPACING.lg}
          onPress={() => setShown(!shown)}
        >
          <Icon name={shown ? 'eye-off' : 'eye'} size={ICON.lg} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      {error === null ? null : (
        <Text
          testID="chat-own-key-error"
          aria-live="polite"
          style={[styles.error, { color: colors.danger }]}
        >
          {error}
        </Text>
      )}
    </View>
  )
}

/** What the person should know before giving a key away. */
function KeyFacts({ service }: { readonly service: OwnService }): React.JSX.Element {
  const text = useChatText()
  const { company } = service
  const known = service.service === 'anthropic' || service.service === 'openai'
  return (
    <Section testID="chat-own-facts">
      <Row
        icon="credit-card"
        label={text('chat.own.facts.pay')}
        description={text(`chat.own.facts.pay.${known ? service.service : 'other'}`, { company })}
      />
      <Row
        icon="user"
        label={text('chat.own.facts.yours')}
        description={text('chat.own.facts.yours.detail')}
      />
      <Row
        icon="key-round"
        label={text('chat.own.facts.hub')}
        description={text('chat.own.facts.hub.detail')}
        last
      />
    </Section>
  )
}

export interface KeyPageProps {
  readonly service: OwnService
  readonly value: string
  readonly onChange: (value: string) => void
  readonly refused: OwnRefusal | null
  readonly busy: boolean
  /** Without the spaces a copy brings along. */
  readonly onTry: (key: string) => void
  readonly onBack: () => void
}

export function KeyPage(props: KeyPageProps): React.JSX.Element {
  const { service, value, onChange, refused, busy, onTry, onBack } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const openSite = useOpenSite()
  const { name, company, keysUrl } = service
  const key = value.trim()
  return (
    <SettingsPage
      testID="chat-own-key-page"
      title={name}
      onBack={onBack}
      foot={
        <Button
          testID="chat-own-try"
          size="lg"
          label={text(refused === null ? 'chat.own.key.try' : 'chat.retry')}
          busy={busy}
          disabled={key === ''}
          onPress={() => onTry(key)}
        />
      }
    >
      <KeyField
        value={value}
        error={refused === null ? null : refusalText(text, refused, service)}
        disabled={busy}
        onChange={onChange}
      />
      <Pressable
        testID="chat-own-key-site"
        accessibilityRole="link"
        hitSlop={SPACING.md}
        style={styles.link}
        onPress={() => openSite(keysUrl)}
      >
        <Text style={[styles.label, { color: colors.primary }]}>
          {text('chat.own.key.create', { company })}
        </Text>
        <Icon name="external-link" size={ICON.sm} color={colors.primary} />
      </Pressable>
      {refused === 'key-refused' ? (
        <NoteBox
          testID="chat-own-key-advice"
          lines={[text('chat.own.key.check'), text('chat.own.key.old')]}
          actions={[]}
        />
      ) : null}
      <KeyFacts service={service} />
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  field: { gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    minHeight: CONTROL.lg,
    paddingHorizontal: SPACING.lg,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
  },
  input: { flex: 1, paddingVertical: SPACING.lg, fontSize: TYPOGRAPHY.size.md, outlineWidth: 0 },
  error: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xs,
  },
})
