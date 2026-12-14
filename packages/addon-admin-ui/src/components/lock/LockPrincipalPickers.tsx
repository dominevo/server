/**
 * The two pickers behind "who operated this lock" (planning#1234): the users
 * (observed principals of the chosen locks plus free-text names) and the methods
 * (PIN, card, fingerprint, ...). One implementation for the notification rule
 * editor and the automation trigger row; each edits a draft only - the dialog or
 * the automation editor saves it.
 *
 * Candidates come from `device-transitions.listLockPrincipals`. An unanswered
 * read is a skeleton, an answered empty list says so, a failed read is an error -
 * and in every case a name can still be typed.
 */
import {
  type DevicePrincipalMethod,
  DevicePrincipalMethodSchema,
  type NcLockUserMatch,
} from '@dominevo/types'
import {
  Badge,
  Button,
  ErrorBox,
  Input,
  MultiSelectDropdown,
  Skeleton,
  trpc,
} from '@dominevo/ui-library'
import { X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  addFreeUserName,
  type LockCandidatesState,
  type LockPrincipalRead,
  lockCandidatesState,
  toggleMethod,
  toggleUserMatch,
  userMatchKey,
} from './lock-principal-model'

/** Every way a lock can name, in the order the catalogue offers them. */
export const LOCK_METHOD_ORDER: readonly DevicePrincipalMethod[] =
  DevicePrincipalMethodSchema.options

const METHOD_LABELS: Readonly<Record<DevicePrincipalMethod, readonly [string, string]>> = {
  pin: ['pin', 'PIN'],
  rfid: ['rfid', 'Card'],
  fingerprint: ['fingerprint', 'Fingerprint'],
  'finger-vein': ['fingerVein', 'Finger vein'],
  face: ['face', 'Face'],
  biometric: ['biometric', 'Biometric'],
  manual: ['manual', 'Manual'],
  remote: ['remote', 'Remote'],
  auto: ['auto', 'Automatic'],
  schedule: ['schedule', 'Schedule'],
  unknown: ['unknown', 'Unknown method'],
}

/** The method's label, from the same keys the lock history uses. */
export function useMethodLabel(): (method: DevicePrincipalMethod) => string {
  const { t } = useTranslation()
  return (method) => {
    const [key, fallback] = METHOD_LABELS[method]
    return t(`uiLibrary.deviceCard.history.principalMethod.${key}`, fallback)
  }
}

/** The observed principals of the given locks, as one answered / pending / failed state. */
export function useLockUserCandidates(deviceIds: readonly number[]): LockCandidatesState {
  const queries = trpc.useQueries((q) =>
    deviceIds.map((deviceId) =>
      q.deviceTransitions.listLockPrincipals({ deviceId }, { retry: false }),
    ),
  )
  const reads: readonly LockPrincipalRead[] = deviceIds.map((deviceId, i) => ({
    deviceId,
    isPending: queries[i]?.isPending ?? true,
    isError: queries[i]?.isError ?? false,
    data: queries[i]?.data,
  }))
  return lockCandidatesState(reads)
}

interface LockUsersPickerProps {
  /** The locks the condition covers; their observed users are offered. */
  readonly deviceIds: readonly number[]
  readonly value: readonly NcLockUserMatch[]
  readonly onChange: (next: readonly NcLockUserMatch[]) => void
}

function matchLabel(match: NcLockUserMatch, unnamed: (userRef: string) => string): string {
  if (match.name !== undefined) return match.name
  return match.ref === undefined ? '' : unnamed(match.ref.userRef)
}

export function LockUsersPicker({ deviceIds, value, onChange }: LockUsersPickerProps) {
  const { t } = useTranslation()
  const state = useLockUserCandidates(deviceIds)
  const [draft, setDraft] = useState('')
  const unnamed = (userRef: string): string =>
    t('notificationRules.lockUsers.unnamedUser', 'User {{userRef}}', {
      userRef,
    })
  const addDraft = (): void => {
    onChange(addFreeUserName(value, draft))
    setDraft('')
  }
  const selectedKeys = new Set(value.map(userMatchKey))
  return (
    <div className="mt-1 space-y-1.5" data-testid="lock-users-picker">
      {state.status === 'pending' && (
        <div
          data-testid="lock-users-loading"
          aria-label={t(
            'notificationRules.lockUsers.loading',
            'Reading who has operated this lock…',
          )}
        >
          <Skeleton className="h-8 w-48" />
        </div>
      )}
      {state.status === 'error' && (
        <div data-testid="lock-users-error">
          <ErrorBox
            message={t(
              'notificationRules.lockUsers.loadFailed',
              'The users of this lock could not be read. You can still type a name.',
            )}
          />
        </div>
      )}
      {state.status === 'idle' && (
        <p className="text-caption text-foreground-muted" data-testid="lock-users-no-lock">
          {t(
            'notificationRules.lockUsers.noLock',
            'Choose a lock on the Devices tab to pick from the users it has reported. You can type a name now.',
          )}
        </p>
      )}
      {state.status === 'ready' && state.candidates.length === 0 && (
        <p className="text-caption text-foreground-muted" data-testid="lock-users-empty">
          {t(
            'notificationRules.lockUsers.empty',
            'No one has operated this lock yet. Type the name the lock will report.',
          )}
        </p>
      )}
      {state.status === 'ready' && state.candidates.length > 0 && (
        <MultiSelectDropdown
          label={t('notificationRules.lockUsers.placeholder', 'Users the lock has reported')}
          options={state.candidates.map((candidate) => ({
            id: candidate.key,
            label: candidate.name ?? unnamed(candidate.userRef ?? ''),
          }))}
          selected={state.candidates
            .filter((c) => selectedKeys.has(userMatchKey(c.match)))
            .map((c) => c.key)}
          onChange={(ids) => {
            const wanted = new Set(ids)
            for (const candidate of state.candidates) {
              if (wanted.has(candidate.key) !== selectedKeys.has(userMatchKey(candidate.match))) {
                onChange(toggleUserMatch(value, candidate.match))
                return
              }
            }
          }}
        />
      )}
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1" data-testid="lock-users-selected">
          {value.map((match) => {
            const label = matchLabel(match, unnamed)
            return (
              <Badge key={userMatchKey(match)} variant="neutral">
                {label}
                <Button
                  variant="unstyled"
                  type="button"
                  className="ml-1 text-foreground-subtle hover:text-danger"
                  aria-label={t('notificationRules.lockUsers.remove', 'Remove {{name}}', {
                    name: label,
                  })}
                  onClick={() => onChange(toggleUserMatch(value, match))}
                >
                  <X className="h-3 w-3" />
                </Button>
              </Badge>
            )
          })}
        </div>
      )}
      {state.status === 'ready' && state.someFailed && (
        <p className="text-caption text-foreground-subtle" data-testid="lock-users-partial-failure">
          {t(
            'notificationRules.lockUsers.someFailed',
            'Some locks could not be read, so the list may be incomplete. You can still type a name.',
          )}
        </p>
      )}
      {state.status === 'ready' && !state.complete && state.candidates.length > 0 && (
        <p className="text-caption text-foreground-subtle">
          {t(
            'notificationRules.lockUsers.partial',
            'Only the most recent operations were read. Type a name that is not listed.',
          )}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Input
          value={draft}
          placeholder={t('notificationRules.lockUsers.addCustom', 'Type a name and press Enter')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addDraft()
            }
          }}
          data-testid="lock-users-custom"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={draft.trim().length === 0}
          onClick={addDraft}
        >
          {t('notificationRules.lockUsers.add', 'Add')}
        </Button>
      </div>
    </div>
  )
}

interface LockMethodsPickerProps {
  readonly value: readonly DevicePrincipalMethod[]
  readonly onChange: (next: readonly DevicePrincipalMethod[]) => void
}

export function LockMethodsPicker({ value, onChange }: LockMethodsPickerProps) {
  const label = useMethodLabel()
  return (
    <div className="mt-1 flex flex-wrap gap-1" role="group" data-testid="lock-methods-picker">
      {LOCK_METHOD_ORDER.map((method) => {
        const on = value.includes(method)
        return (
          <Button
            key={method}
            type="button"
            size="xs"
            variant={on ? 'primary' : 'outline'}
            aria-pressed={on}
            data-testid={`lock-method-${method}`}
            onClick={() => onChange(toggleMethod(LOCK_METHOD_ORDER, value, method))}
          >
            {label(method)}
          </Button>
        )
      })}
    </div>
  )
}
