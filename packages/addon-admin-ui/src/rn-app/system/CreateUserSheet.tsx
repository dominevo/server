/**
 * CreateUserSheet — a new viewer account: a name and its first password, as the web Admin's form asks.
 * The password lives only in this sheet's draft until Create; it is never shown back, never put in a
 * message, and the draft is dropped when the sheet closes.
 */
import React, { useState } from 'react'
import { FormSheet, KEEP_SECRET, type FormFieldSpec, type SecretChange } from '@dominevo/viewer-kit'
import { useAdminT } from '../shared/use-admin-t.js'
import { MIN_PASSWORD_LENGTH, newUserProblem, type NewUserProblem } from './access-model.js'
import { errorText, useCreateUser } from './system-api.js'

const USERNAME = 'username'
const PASSWORD = 'password'

const PROBLEM_FIELD: Readonly<Record<NewUserProblem, string>> = {
  'username-required': USERNAME,
  'username-invalid': USERNAME,
  'password-short': PASSWORD,
}

export interface CreateUserSheetProps {
  readonly visible: boolean
  readonly onClose: () => void
  /** Called once the hub created the account, to read the people again. */
  readonly onCreated: () => void
}

export function CreateUserSheet({
  visible,
  onClose,
  onCreated,
}: CreateUserSheetProps): React.JSX.Element {
  const t = useAdminT()
  const create = useCreateUser()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState<SecretChange>(KEEP_SECRET)
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})

  const fields: readonly FormFieldSpec[] = [
    { id: USERNAME, label: t('system.newUser.username'), required: true },
    {
      id: PASSWORD,
      label: t('system.newUser.password'),
      kind: 'secret',
      required: true,
      isSet: false,
      help: t('system.newUser.passwordHelp', { count: MIN_PASSWORD_LENGTH }),
    },
  ]
  const reset = (): void => {
    setUsername('')
    setPassword(KEEP_SECRET)
    setErrors({})
  }
  const close = (): void => {
    reset()
    onClose()
  }
  const submit = (): void => {
    const typed = password.kind === 'set' ? password.value : ''
    const problem = newUserProblem(username, typed)
    if (problem !== null) {
      setErrors({
        [PROBLEM_FIELD[problem]]: t(`system.newUser.problem.${problem}`, {
          count: MIN_PASSWORD_LENGTH,
        }),
      })
      return
    }
    setErrors({})
    create
      .mutateAsync({
        username: username.trim(),
        password: typed,
        isAdmin: false,
      })
      .then(
        () => {
          reset()
          onCreated()
          onClose()
        },
        (err: unknown) => setErrors({ [USERNAME]: errorText(err) }),
      )
  }

  return (
    <FormSheet
      visible={visible}
      title={t('system.newUser.title')}
      fields={fields}
      values={{ [USERNAME]: username }}
      secrets={{ [PASSWORD]: password }}
      onChange={(id, value) => {
        if (id === USERNAME) setUsername(value)
      }}
      onSecretChange={(id, change) => {
        if (id === PASSWORD) setPassword(change)
      }}
      serverErrors={errors}
      submitLabel={t('system.newUser.create')}
      busy={create.isPending}
      onSubmit={submit}
      onCancel={close}
    />
  )
}
