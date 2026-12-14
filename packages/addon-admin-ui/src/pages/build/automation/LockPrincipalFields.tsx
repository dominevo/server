/**
 * "Operated by / with" on a `device-becomes` row over a lock (planning#1234): the
 * trigger fires only when the lock says one of these users, or one of these ways,
 * operated it. The same pickers as the notification rule editor; each edit is a
 * change to the draft leaf, saved with the automation.
 *
 * Shown only for the lock-control capability, and not beside a hold: who acted is
 * read the moment the lock moves, which a held value no longer is.
 */
import type { DeviceBecomesLeaf, LockPrincipalFilter } from '@dominevo/types'
import { holdOf } from '@dominevo/types'
import { useTranslation } from 'react-i18next'
import { LockMethodsPicker, LockUsersPicker } from '../../../components/lock/LockPrincipalPickers'
import { PickerLabel } from './FieldPicker'

const LOCK_CONTROL_CAP = 'lock-control'

interface LockPrincipalFieldsProps {
  readonly leaf: DeviceBecomesLeaf
  readonly onChange: (next: DeviceBecomesLeaf) => void
}

/** The leaf with `principal` set, or the key removed when neither list names anything. */
export function withPrincipal(
  leaf: DeviceBecomesLeaf,
  principal: LockPrincipalFilter,
): DeviceBecomesLeaf {
  const { principal: _old, ...rest } = leaf
  const users = principal.users ?? []
  const methods = principal.methods ?? []
  if (users.length === 0 && methods.length === 0) return rest
  return {
    ...rest,
    principal: {
      ...(users.length > 0 ? { users } : {}),
      ...(methods.length > 0 ? { methods } : {}),
    },
  }
}

export function LockPrincipalFields({ leaf, onChange }: LockPrincipalFieldsProps) {
  const { t } = useTranslation()
  if (leaf.cap !== LOCK_CONTROL_CAP || leaf.fieldPath !== 'state' || holdOf(leaf) !== undefined)
    return null
  const users = leaf.principal?.users ?? []
  const methods = leaf.principal?.methods ?? []
  return (
    <div className="w-full min-w-0 space-y-2" data-testid="lock-principal-fields">
      <p className="text-xs text-foreground-subtle">
        {t(
          'automation.lockPrincipal.hint',
          'Only fire when the lock says one of these users, or one of these ways, operated it.',
        )}
      </p>
      <div>
        <PickerLabel>{t('automation.lockPrincipal.users', 'Operated by')}</PickerLabel>
        <LockUsersPicker
          deviceIds={[leaf.deviceId]}
          value={users}
          onChange={(next) =>
            onChange(withPrincipal(leaf, { users: [...next], methods: [...methods] }))
          }
        />
      </div>
      <div>
        <PickerLabel>{t('automation.lockPrincipal.methods', 'Operated with')}</PickerLabel>
        <LockMethodsPicker
          value={methods}
          onChange={(next) =>
            onChange(withPrincipal(leaf, { users: [...users], methods: [...next] }))
          }
        />
      </div>
    </div>
  )
}
