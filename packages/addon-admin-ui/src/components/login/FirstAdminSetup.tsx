import { Button, Input, PasswordInput } from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/** The shortest password the hub accepts for the first administrator. */
export const FIRST_ADMIN_MIN_PASSWORD = 8

export interface FirstAdminSetupProps {
  /** Creates the account and signs in; rejects with the hub's refusal. */
  readonly onCreate: (username: string, password: string) => Promise<void>
  /** A refusal to show above the form (empty when none). */
  readonly error: string
  readonly submitting: boolean
}

/**
 * The login page of a hub nobody has an account on: asks straight away for the first
 * administrator's name and password (twice) instead of a sign-in it could never satisfy.
 */
export function FirstAdminSetup({ onCreate, error, submitting }: FirstAdminSetupProps) {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [shown, setShown] = useState(false)

  const tooShort = password.length > 0 && password.length < FIRST_ADMIN_MIN_PASSWORD
  const mismatch = confirm.length > 0 && confirm !== password
  const ready =
    username.trim().length > 0 &&
    password.length >= FIRST_ADMIN_MIN_PASSWORD &&
    confirm === password

  const handleSubmit = (e: React.SyntheticEvent): void => {
    e.preventDefault()
    if (!ready || submitting) return
    void onCreate(username.trim(), password)
  }

  return (
    <form
      data-testid="first-admin-form"
      onSubmit={handleSubmit}
      className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-xl shadow-black/10"
    >
      <div className="space-y-1 border-b border-border pb-3">
        <h1 className="text-sm font-semibold text-foreground">
          {t('login.setup.title', 'Create the administrator')}
        </h1>
        <p className="text-xs text-foreground-subtle">
          {t(
            'login.setup.explanation',
            'This hub has no accounts yet. This first account is the emergency (break-glass) administrator: keep its password safe, you can add everyone else afterwards.',
          )}
        </p>
      </div>

      {error && (
        <div
          data-testid="login-error"
          className="rounded-md bg-danger/10 border border-danger/20 px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground-subtle">
          {t('login.username', 'Username')}
        </label>
        <Input
          data-testid="first-admin-username"
          type="text"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-foreground-disabled focus:border-primary focus:ring-1 focus:ring-primary/30 outline-none transition-all"
          autoFocus
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground-subtle">
          {t('login.password', 'Password')}
        </label>
        <PasswordInput
          data-testid="first-admin-password"
          autoComplete="new-password"
          value={password}
          onValueChange={setPassword}
          shown={shown}
          onToggleShown={() => setShown(!shown)}
        />
        <p className={tooShort ? 'text-xs text-danger' : 'text-xs text-foreground-subtle'}>
          {t('login.setup.passwordHint', 'At least {{count}} characters.', {
            count: FIRST_ADMIN_MIN_PASSWORD,
          })}
        </p>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground-subtle">
          {t('login.setup.confirmPassword', 'Confirm password')}
        </label>
        <PasswordInput
          data-testid="first-admin-confirm"
          autoComplete="new-password"
          value={confirm}
          onValueChange={setConfirm}
          shown={shown}
          onToggleShown={() => setShown(!shown)}
        />
        {mismatch && (
          <p className="text-xs text-danger">
            {t('login.setup.mismatch', 'The two passwords do not match.')}
          </p>
        )}
      </div>

      <Button
        variant="unstyled"
        data-testid="first-admin-submit"
        type="submit"
        disabled={submitting || !ready}
        className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 hover:shadow-lg hover:shadow-primary/30 disabled:opacity-50 disabled:shadow-none transition-all"
      >
        {submitting ? (
          <span className="flex items-center justify-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground" />
            {t('login.setup.creating', 'Creating…')}
          </span>
        ) : (
          t('login.setup.create', 'Create administrator')
        )}
      </Button>
    </form>
  )
}
