import type { NetIdentity } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FormField,
  Input,
  PasswordInput,
  Select,
  Textarea,
  useNetHostsSaveIdentity,
} from '@dominevo/ui-library'
import { type JSX, useEffect, useState } from 'react'
import { useT } from '../i18n/index.js'
import { messageOf } from './lib/refusals'

export interface IdentityDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onSaved: (identity: NetIdentity) => void
}

type SignInMethod = NetIdentity['method']

/**
 * A new sign-in. Its secret goes to the hub keychain on Save and is never read
 * back: a host and a share only ever name a sign-in.
 */
export function IdentityDialog({ open, onClose, onSaved }: IdentityDialogProps): JSX.Element {
  const { t } = useT()
  const save = useNetHostsSaveIdentity()
  const [label, setLabel] = useState('')
  const [username, setUsername] = useState('')
  const [method, setMethod] = useState<SignInMethod>('password')
  const [password, setPassword] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [shown, setShown] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setLabel('')
    setUsername('')
    setMethod('password')
    setPassword('')
    setPrivateKey('')
    setPassphrase('')
    setShown(false)
    setProblem(null)
  }, [open])

  const secretGiven = method === 'password' ? password.length > 0 : privateKey.trim().length > 0
  const complete = label.trim().length > 0 && username.trim().length > 0 && secretGiven

  const submit = (): void => {
    setProblem(null)
    const base = { label: label.trim(), username: username.trim(), method }
    const input =
      method === 'password'
        ? { ...base, password }
        : passphrase.length > 0
          ? { ...base, privateKey, passphrase }
          : { ...base, privateKey }
    save
      .mutateAsync(input)
      .then(onSaved)
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="sm" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('identity.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <FormField label={t('identity.label')} required>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} />
          </FormField>
          <FormField label={t('identity.username')} required>
            <Input
              value={username}
              autoComplete="off"
              onChange={(e) => setUsername(e.target.value)}
            />
          </FormField>
          <FormField label={t('identity.method')}>
            <Select
              value={method}
              options={[
                { value: 'password', label: t('identity.methodPassword') },
                { value: 'key', label: t('identity.methodKey') },
              ]}
              onChange={(e) => setMethod(e.target.value === 'key' ? 'key' : 'password')}
            />
          </FormField>
          {method === 'password' ? (
            <FormField label={t('identity.password')} required>
              <PasswordInput
                value={password}
                onValueChange={setPassword}
                shown={shown}
                onToggleShown={() => setShown((v) => !v)}
                autoComplete="new-password"
              />
            </FormField>
          ) : (
            <>
              <FormField label={t('identity.privateKey')} required>
                <Textarea
                  value={privateKey}
                  rows={5}
                  spellCheck={false}
                  className="font-mono text-xs"
                  onChange={(e) => setPrivateKey(e.target.value)}
                />
              </FormField>
              <FormField label={t('identity.passphrase')}>
                <PasswordInput
                  value={passphrase}
                  onValueChange={setPassphrase}
                  shown={shown}
                  onToggleShown={() => setShown((v) => !v)}
                  autoComplete="new-password"
                />
              </FormField>
            </>
          )}
          <p className="text-xs text-foreground-muted">{t('identity.keychainNote')}</p>
          {problem !== null ? <ErrorBox message={problem} /> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!complete || save.isPending} onClick={submit}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
