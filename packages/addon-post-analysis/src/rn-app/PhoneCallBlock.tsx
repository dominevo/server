/**
 * PhoneCallBlock — "Simulate doorbell call": ring THIS phone through the path of a real doorbell press (host API 17,
 * `useKitSendTestCall`). Camera, start delay, ring time and an optional simulated end. One tap sends one call: a
 * one-shot action, nothing is stored (planning#675). The page mounts it only when the viewer carries the hook.
 */
import React, { useState } from 'react'
import type { NcData } from './nc-api.js'
import { cameraOptions, type NcCamera } from './nc-model.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import {
  DEFAULT_RING_SECONDS,
  EMPTY_CALL_DRAFT,
  TEST_CALL_DELAYS,
  TEST_CALL_END_AFTER_SECONDS,
  TEST_CALL_END_KINDS,
  TEST_CALL_END_LABEL_KEYS,
  delayOfValue,
  endKindOfValue,
  TEST_CALL_RING_SECONDS,
  testCallReady,
  type TestCallDraft,
} from './phone-model.js'
import { useSendTestCall } from './kit-extras.js'
import { NO_CAMERA, PhoneCameraChooser } from './phone-camera-chooser.js'
import { PhoneChoiceRow } from './phone-choice-row.js'
import { PhoneOutcomeRow, type PhoneOutcome } from './phone-outcome.js'
import { runTestCall } from './phone-send.js'
import { useNcT } from './use-nc-t.js'

const DEFAULT_VALUE = 'default'
const NO_END = 'none'

export function PhoneCallBlock({
  cameras,
  serverId,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
  /** The server chosen in the test panel (host API 18); null: the active one. */
  readonly serverId: string | null
}): React.JSX.Element {
  const t = useNcT()
  const call = useSendTestCall()
  const [draft, setDraft] = useState<TestCallDraft>(EMPTY_CALL_DRAFT)
  const [outcome, setOutcome] = useState<PhoneOutcome>({ kind: 'idle' })
  const sending = outcome.kind === 'sending'
  const ready = testCallReady(draft)
  const choices = [
    { value: NO_CAMERA, label: t('app.phone.call.cameraAuto') },
    ...cameraOptions(cameras.data ?? []),
  ]

  // One explicit tap rings once: a one-shot action, never a stored setting (planning#675).
  const send = async (): Promise<void> => {
    setOutcome({ kind: 'sending' })
    setOutcome(await runTestCall(call.send, { ...draft, serverId }, t))
  }

  return (
    <Block title={t('app.phone.call.title')}>
      <CardRow first>
        <Muted text={t('app.phone.call.hint')} />
      </CardRow>
      {choices.length > 1 ? (
        <PhoneCameraChooser
          label={t('app.phone.cameraLabel')}
          choices={choices}
          cameraId={draft.cameraId}
          onChange={(cameraId) => setDraft({ ...draft, cameraId })}
        />
      ) : null}
      <PhoneChoiceRow
        label={t('app.phone.call.delayLabel')}
        choices={TEST_CALL_DELAYS.map((value) => ({
          value: String(value),
          label:
            value === 0
              ? t('app.phone.call.delayNow')
              : t('app.phone.call.seconds', { seconds: value }),
        }))}
        value={String(draft.delaySeconds)}
        onChange={(value) =>
          setDraft({ ...draft, delaySeconds: delayOfValue(value) ?? draft.delaySeconds })
        }
        testID="phone-call-delay"
      />
      <PhoneChoiceRow
        label={t('app.phone.call.ringLabel')}
        choices={[
          {
            value: DEFAULT_VALUE,
            label: t('app.phone.call.ringDefault', { seconds: DEFAULT_RING_SECONDS }),
          },
          ...TEST_CALL_RING_SECONDS.map((value) => ({
            value: String(value),
            label: t('app.phone.call.seconds', { seconds: value }),
          })),
        ]}
        value={draft.ringSeconds === null ? DEFAULT_VALUE : String(draft.ringSeconds)}
        onChange={(value) =>
          setDraft({ ...draft, ringSeconds: value === DEFAULT_VALUE ? null : Number(value) })
        }
        testID="phone-call-ring"
      />
      <PhoneChoiceRow
        label={t('app.phone.call.endLabel')}
        choices={[
          { value: NO_END, label: t('app.phone.call.endNone') },
          ...TEST_CALL_END_KINDS.map((kind) => ({
            value: kind,
            label: t(TEST_CALL_END_LABEL_KEYS[kind]),
          })),
        ]}
        value={draft.endKind ?? NO_END}
        onChange={(value) =>
          setDraft({ ...draft, endKind: value === NO_END ? null : endKindOfValue(value) })
        }
        testID="phone-call-end"
      />
      {draft.endKind === null ? null : (
        <PhoneChoiceRow
          label={t('app.phone.call.endAfterLabel')}
          choices={TEST_CALL_END_AFTER_SECONDS.map((value) => ({
            value: String(value),
            label: t('app.phone.call.seconds', { seconds: value }),
          }))}
          value={String(draft.endAfterSeconds)}
          onChange={(value) => setDraft({ ...draft, endAfterSeconds: Number(value) })}
          testID="phone-call-end-after"
        />
      )}
      {ready ? null : (
        <CardRow>
          <Muted text={t('app.phone.call.endTooLate')} />
        </CardRow>
      )}
      <CardRow>
        <ActionButton
          label={t(sending ? 'app.phone.sending' : 'app.phone.call.send')}
          tone="primary"
          icon="phone"
          disabled={sending || !ready}
          onPress={() => void send()}
        />
      </CardRow>
      <PhoneOutcomeRow outcome={outcome} />
    </Block>
  )
}
