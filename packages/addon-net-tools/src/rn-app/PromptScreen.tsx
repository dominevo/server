/**
 * PromptScreen — the one-line question the kit has no dialog for (a share name, a new file name): a pushed
 * screen with a field and a confirm. The caller validates and performs the action; an error it throws is
 * shown here, under the field, and the screen stays.
 */
import React, { useState } from 'react'
import { ActionButton, Field, PushedFrame } from './NetUi.js'
import { errorText } from './net-model.js'
import { useNetT } from './use-net-t.js'

export interface PromptRequest {
  readonly title: string
  readonly subtitle?: string
  readonly label: string
  readonly initial: string
  readonly confirmLabel: string
  readonly hint?: string
  /** `null` = acceptable; else the sentence that says why not. */
  readonly validate: (value: string) => string | null
  readonly onSubmit: (value: string) => Promise<void>
}

export function PromptScreen({
  request,
  onClose,
}: {
  readonly request: PromptRequest
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNetT()
  const [value, setValue] = useState(request.initial)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const invalid = request.validate(value)

  // One explicit tap performs the action: a one-shot, not a settings edit.
  const submit = (): void => {
    setBusy(true)
    setProblem(null)
    request.onSubmit(value).then(
      () => {
        setBusy(false)
        onClose()
      },
      (err: unknown) => {
        setBusy(false)
        setProblem(errorText(err))
      },
    )
  }

  return (
    <PushedFrame
      title={request.title}
      {...(request.subtitle === undefined ? {} : { subtitle: request.subtitle })}
      onClose={onClose}
      testID="net-prompt"
      footer={
        <>
          <ActionButton label={t('net.cancel')} onPress={onClose} />
          <ActionButton
            label={request.confirmLabel}
            tone="primary"
            disabled={busy || invalid !== null}
            onPress={submit}
          />
        </>
      }
    >
      <Field
        label={request.label}
        value={value}
        onChangeText={setValue}
        {...(request.hint === undefined ? {} : { hint: request.hint })}
        {...(problem === null
          ? value.length > 0 && invalid !== null
            ? { error: invalid }
            : {}
          : { error: problem })}
      />
    </PushedFrame>
  )
}
