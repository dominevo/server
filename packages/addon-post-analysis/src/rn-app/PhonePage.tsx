/**
 * PhonePage — Settings › This phone. The push status of THIS phone (state, the host's own detail line, the
 * device's registered name, an Enable button that opens the viewer's permission flow) and a test
 * notification (media and a camera to render it from, Send). Both come from the viewer's host API 10 hooks;
 * the page is only mounted when the viewer carries them. Sending is a one-shot action, nothing is stored.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import * as kit from '@dominevo/viewer-kit'
import { useKitTheme } from '@dominevo/viewer-kit'
import { useNcGroups, type NcData } from './nc-api.js'
import { cameraOptions, type NcCamera } from './nc-model.js'
import { ActionButton, Block, CardRow, Muted, Primary, SectionRoot } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import {
  EMPTY_TEST_DRAFT,
  NO_GROUP,
  testPanelView,
  PHONE_MEDIA_LABEL_KEYS,
  PHONE_TEST_MEDIA,
  phoneStateView,
  testPushReady,
  serverPickerVisible,
  testServerId,
  mediaHintKey,
  toggleMedia,
  type PhoneTone,
  type TestPushDraft,
} from './phone-model.js'
import { ChipMultiselect } from './ui/ChipMultiselect.js'
import { NO_CAMERA, PhoneCameraChooser } from './phone-camera-chooser.js'
import { HAS_TEST_CALL, HAS_TEST_TARGETS, useTestTargets } from './kit-extras.js'
import { PhoneCallBlock } from './PhoneCallBlock.js'
import { PhoneChoiceRow } from './phone-choice-row.js'
import { PhoneOutcomeRow, type PhoneOutcome } from './phone-outcome.js'
import { runTestPush } from './phone-send.js'
import { useNcT } from './use-nc-t.js'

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
  const panel = testPanelView(HAS_TEST_CALL)
  const groups = useNcGroups(panel.readGroups)
  const targets = useTestTargets()
  const [outcome, setOutcome] = useState<PhoneOutcome>({ kind: 'idle' })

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

  const groupChoices = [
    { value: NO_GROUP, label: t('app.phone.groupNone') },
    ...(groups.data ?? []).map((group) => ({ value: group.id, label: group.name })),
  ]

  const [pickedServer, setPickedServer] = useState<string | null>(null)
  const serverId = testServerId(HAS_TEST_TARGETS, targets, pickedServer)
  const serverChoices = targets.map((target) => ({
    value: target.serverId,
    label: target.name,
  }))

  const mediaHint = mediaHintKey(draft.media)

  // One explicit tap sends one notification: a one-shot action, never a stored setting (planning#675).
  const send = async (): Promise<void> => {
    setOutcome({ kind: 'sending' })
    setOutcome(await runTestPush(test.send, { ...draft, serverId }, t))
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
              <Text style={{ color: colors.foregroundMuted, fontSize: TYPOGRAPHY.size.sm }}>
                {t(mediaHint)}
              </Text>
            )}
          </View>
        </CardRow>
        {choices.length > 1 ? (
          <PhoneCameraChooser
            label={t('app.phone.cameraLabel')}
            choices={choices}
            cameraId={draft.cameraId}
            onChange={(cameraId) => setDraft({ ...draft, cameraId })}
          />
        ) : null}
        {panel.groupPicker && groupChoices.length > 1 ? (
          <PhoneChoiceRow
            label={t('app.phone.groupLabel')}
            choices={groupChoices}
            value={draft.bucketId ?? NO_GROUP}
            onChange={(value) =>
              setDraft({ ...draft, bucketId: value === NO_GROUP ? null : value })
            }
            testID="phone-test-group"
          />
        ) : null}
        {serverPickerVisible(HAS_TEST_TARGETS, targets) ? (
          <PhoneChoiceRow
            label={t('app.phone.serverLabel')}
            choices={serverChoices}
            value={serverId ?? ''}
            onChange={setPickedServer}
            testID="phone-test-server"
          />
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
        <PhoneOutcomeRow outcome={outcome} />
      </Block>
      {panel.callBlock ? (
        <PhoneCallBlock cameras={cameras} serverId={serverId} />
      ) : (
        <Block title={t('app.phone.call.title')}>
          <CardRow first>
            <Muted text={t('app.phone.call.updateApp')} />
          </CardRow>
        </Block>
      )}
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: SPACING.sm },
  state: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
