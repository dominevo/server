/**
 * PhonePage — Settings › This phone. The push status of THIS phone (state, the host's own detail line, the
 * device's registered name, an Enable button that opens the viewer's permission flow) and a test
 * notification (media and a camera to render it from, Send). Both come from the viewer's host API 10 hooks;
 * the page is only mounted when the viewer carries them. Sending is a one-shot action, nothing is stored.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import * as kit from '@dominevo/viewer-kit'
import { SelectRow, useKitTheme } from '@dominevo/viewer-kit'
import type { NcData } from './nc-api.js'
import { cameraOptions, type NcCamera } from './nc-model.js'
import { ActionButton, Block, CardRow, Muted, Primary, SectionRoot } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import {
  EMPTY_TEST_DRAFT,
  PHONE_MEDIA_LABEL_KEYS,
  PHONE_TEST_MEDIA,
  phoneStateView,
  testPushInputOf,
  testPushReady,
  mediaHintKey,
  toggleMedia,
  type PhoneTone,
  type TestPushDraft,
} from './phone-model.js'
import { ChipMultiselect } from './ui/ChipMultiselect.js'
import { KitSelector } from './kit-extras.js'
import { useNcT } from './use-nc-t.js'

type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'sent' }
  | { readonly kind: 'failed'; readonly error: string }

const NO_CAMERA = 0

export function PhonePage({
  cameras,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const push = kit.useKitPushStatus()
  const test = kit.useKitSendTestPush()
  const [draft, setDraft] = useState<TestPushDraft>(EMPTY_TEST_DRAFT)
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' })

  const view = phoneStateView(push.state)
  const toneColor: Readonly<Record<PhoneTone, string>> = {
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
    neutral: colors.foregroundMuted,
  }
  const sending = outcome.kind === 'sending'
  const ready = testPushReady(draft)
  const choices = [
    { value: NO_CAMERA, label: t('app.phone.cameraNone') },
    ...cameraOptions(cameras.data ?? []),
  ]

  const mediaHint = mediaHintKey(draft.media)

  // One explicit tap sends one notification: a one-shot action, never a stored setting (planning#675).
  const send = async (): Promise<void> => {
    setOutcome({ kind: 'sending' })
    try {
      const result = await test.send(testPushInputOf(draft))
      setOutcome(result.ok ? { kind: 'sent' } : { kind: 'failed', error: result.error })
    } catch (error: unknown) {
      setOutcome({ kind: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <SectionRoot title={t('app.settings.phone')}>
      <Block title={t('app.phone.statusTitle')}>
        <CardRow first>
          <View style={styles.fill}>
            <Text style={[styles.state, { color: toneColor[view.tone] }]}>{t(view.labelKey)}</Text>
            {push.detail === null ? null : <Muted text={push.detail} />}
            {push.deviceName === null ? null : (
              <Muted text={t('app.phone.deviceName', { name: push.deviceName })} />
            )}
          </View>
        </CardRow>
        {view.canEnable ? (
          <CardRow>
            <ActionButton
              label={t('app.phone.enable')}
              tone="primary"
              icon="bell"
              onPress={push.requestPermission}
            />
          </CardRow>
        ) : null}
      </Block>
      <Block title={t('app.phone.testTitle')}>
        <CardRow first>
          <View style={styles.fill}>
            <Primary text={t('app.phone.mediaLabel')} />
            <ChipMultiselect
              options={PHONE_TEST_MEDIA.map((value) => ({
                value,
                label: t(PHONE_MEDIA_LABEL_KEYS[value]),
              }))}
              selected={draft.media}
              onToggle={(medium) => setDraft({ ...draft, media: toggleMedia(draft.media, medium) })}
              disabled={sending}
            />
            {mediaHint === null ? null : (
              <Text style={{ color: colors.foregroundMuted, fontSize: TYPOGRAPHY.size.sm }}>{t(mediaHint)}</Text>
            )}
          </View>
        </CardRow>
        {choices.length > 1 ? (
          KitSelector !== undefined ? (
            // The viewer's one selector (host API 14): a sheet on a phone, searchable from 8 cameras up.
            <CardRow>
              <KitSelector
                kind="single"
                label={t('app.phone.cameraLabel')}
                options={choices.map((choice) => ({ value: String(choice.value), label: choice.label }))}
                value={String(draft.cameraId ?? NO_CAMERA)}
                onChange={(id) => setDraft({ ...draft, cameraId: Number(id) === NO_CAMERA ? null : Number(id) })}
                testID="phone-test-camera"
              />
            </CardRow>
          ) : (
            <SelectRow<number>
              label={t('app.phone.cameraLabel')}
              value={draft.cameraId ?? NO_CAMERA}
              onChange={(id) => setDraft({ ...draft, cameraId: id === NO_CAMERA ? null : id })}
              options={choices}
            />
          )
        ) : null}
        {ready ? null : (
          <CardRow>
            <Text style={{ color: colors.warning, fontSize: TYPOGRAPHY.size.sm }}>
              {t('app.phone.needsCamera')}
            </Text>
          </CardRow>
        )}
        <CardRow>
          <ActionButton
            label={t(sending ? 'app.phone.sending' : 'app.phone.send')}
            tone="primary"
            icon="send"
            disabled={sending || !ready || !test.available}
            onPress={() => void send()}
          />
          {test.available ? null : <Muted text={t('app.phone.notRegistered')} />}
        </CardRow>
        {outcome.kind === 'sent' ? (
          <CardRow>
            <Text style={{ color: colors.success, fontSize: TYPOGRAPHY.size.sm }}>
              {t('app.phone.sent')}
            </Text>
          </CardRow>
        ) : null}
        {outcome.kind === 'failed' ? (
          <CardRow>
            <Text style={{ color: colors.danger, fontSize: TYPOGRAPHY.size.sm }}>
              {outcome.error}
            </Text>
          </CardRow>
        ) : null}
      </Block>
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: SPACING.sm },
  state: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
