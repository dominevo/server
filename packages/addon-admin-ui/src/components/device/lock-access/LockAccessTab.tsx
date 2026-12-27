/**
 * The Access tab of a lock: its users and the credentials each holds, managed through
 * the `lock-credentials` cap (planning#1234). Admin-only; the device page shows the tab
 * only when the cap is bound to this lock (`lockAccessTabVisible`).
 *
 * Reading the table wakes a battery lock, so this page asks for it only on the button; the
 * provider's own bounded read arrives by push. A person's name is Dominevo's (planning#1683):
 * naming writes nothing to the lock. Every action is a one-shot
 * button, a refusal is an answer drawn in one `ErrorBox`, and a PIN never leaves
 * `SetPinDialog` except into the call.
 */
import type { LockCredentialKind, LockUser, LockUserAssignment } from '@dominevo/types'
import {
  Badge,
  Button,
  type DataColumn,
  DataTable,
  ErrorBox,
  KebabMenu,
  type KebabMenuItem,
  SectionCard,
  Skeleton,
  TABLE_SCROLL_MAX_H,
  useDeviceTransitionsListLockPrincipals,
  useLockCredentialsClearCredential,
  useLockCredentialsCreateUser,
  useLockCredentialsDeleteUser,
  useLockCredentialsGetStatus,
  useLockCredentialsListUserNames,
  useLockCredentialsRefreshUsers,
  useLockCredentialsRenameUser,
  useLockCredentialsSetCredential,
  useLockCredentialsSetUserEnabled,
  useLockCredentialsSetUserName,
  usePrompt,
} from '@dominevo/ui-library'
import {
  KeyRound,
  Loader2,
  Pencil,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
  UserPen,
  UserPlus,
  UserX,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMethodLabel } from '../../lock/LockPrincipalPickers'
import { formatRelativeTime } from '../hero/format'
import {
  type ChangeOutcome,
  CREDENTIAL_KIND_KEY,
  changeOutcome,
  type NameProblem,
  refreshedState,
  userNameProblem,
} from './lock-access-model'
import {
  type ActivityRead,
  activityTime,
  latestUserIndex,
  type NamesRead,
  namingOf,
  personLabel,
  unnamedCount,
  userActivity,
} from './lock-naming-model'
import { NameUserDialog } from './NameUserDialog'
import { SetPinDialog } from './SetPinDialog'
import { useLockLive } from './use-lock-user-activity'

/** The history stores an operation just after the lock reports it: read again once it has. */
const HISTORY_SETTLE_MS = 2_500

interface LockAccessTabProps {
  readonly deviceId: number
}

interface Notice {
  readonly text: string
  readonly offerRefresh: boolean
}

type ChangeResult = Parameters<typeof changeOutcome>[0]

const NAME_PROBLEM_KEY: Readonly<Record<NameProblem, string>> = {
  empty: 'lockAccess.name.empty',
  'too-long': 'lockAccess.name.tooLong',
}

export function LockAccessTab({ deviceId }: LockAccessTabProps): ReactNode {
  const { t, i18n } = useTranslation()
  const methodLabel = useMethodLabel()
  const prompt = usePrompt()
  const status = useLockCredentialsGetStatus({ deviceId })
  const userNames = useLockCredentialsListUserNames({ deviceId }, { retry: false })
  const history = useDeviceTransitionsListLockPrincipals({ deviceId }, { retry: false })
  const live = useLockLive(deviceId)
  const setUserName = useLockCredentialsSetUserName()
  const refreshUsers = useLockCredentialsRefreshUsers()
  const createUser = useLockCredentialsCreateUser()
  const renameUser = useLockCredentialsRenameUser()
  const setUserEnabled = useLockCredentialsSetUserEnabled()
  const deleteUser = useLockCredentialsDeleteUser()
  // The PIN is this mutation's `variables`: gcTime 0 keeps the cache from retaining it, and
  // `reset()` (below) drops it from the hook state the moment the call settles.
  const setCredential = useLockCredentialsSetCredential({ gcTime: 0 })
  const clearCredential = useLockCredentialsClearCredential()

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [pinFor, setPinFor] = useState<LockUser | null>(null)

  const [naming, setNaming] = useState<LockUser | null>(null)

  const names: NamesRead =
    userNames.data !== undefined
      ? { status: 'ready', names: userNames.data.names }
      : { status: userNames.isError ? 'error' : 'pending' }
  const activity: ActivityRead =
    history.data !== undefined
      ? { status: 'ready', ...history.data }
      : { status: history.isError ? 'error' : 'pending' }

  // An opening arrives on the slice: the history and the names follow without a reload.
  const latestAt = live.latest?.at ?? null
  const refetchHistory = history.refetch
  useEffect(() => {
    if (latestAt === null) return
    const timer = setTimeout(() => void refetchHistory(), HISTORY_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [latestAt, refetchHistory])
  // So does a table the provider read by itself.
  const refetchStatus = status.refetch
  const refetchNames = userNames.refetch
  useEffect(() => {
    if (live.tableReadAt === null) return
    void refetchStatus()
    void refetchNames()
  }, [live.tableReadAt, refetchStatus, refetchNames])

  const nameOf = (user: LockUser): string => {
    const label = personLabel(user, names)
    return label.kind === 'named' ? label.name : t('lockAccess.userN', { n: label.userIndex })
  }

  const activityText = (user: LockUser): string => {
    const seen = userActivity(user.userIndex, activity, live.latest)
    if (seen.kind === 'pending') return ''
    if (seen.kind === 'never') return t('lockAccess.seen.never')
    if (seen.kind === 'unknown') return t('lockAccess.seen.unknown')
    const when = activityTime(seen.at, Date.now(), i18n.language)
    return seen.method === 'unknown'
      ? when
      : t('lockAccess.seen.at', { when, method: methodLabel(seen.method) })
  }

  /** One door for every call: a refusal becomes the notice, a throw a generic one (never its text). */
  async function run(call: () => Promise<ChangeResult>, notFoundKey?: string): Promise<boolean> {
    setBusy(true)
    setNotice(null)
    try {
      const result = await call()
      const outcome: ChangeOutcome = changeOutcome(result)
      if (outcome.ok) {
        await Promise.all([status.refetch(), userNames.refetch()])
        return true
      }
      const gone = !result.ok && result.reason === 'not-found' ? notFoundKey : undefined
      setNotice({
        text: t(gone ?? outcome.message.key, outcome.message.values),
        offerRefresh: outcome.offerRefresh,
      })
      return false
    } catch {
      setNotice({ text: t('lockAccess.callFailed'), offerRefresh: false })
      return false
    } finally {
      setBusy(false)
    }
  }

  const refresh = () => run(() => refreshUsers.mutateAsync({ deviceId }))

  async function askName(
    title: string,
    confirmLabel: string,
    defaultValue = '',
    message?: string,
  ): Promise<string | null> {
    const value = await prompt({
      title,
      ...(message === undefined ? {} : { message }),
      label: t('lockAccess.name.label'),
      placeholder: t('lockAccess.name.hint'),
      defaultValue,
      confirmLabel,
      validate: (v) => {
        const problem = userNameProblem(v)
        return problem === null ? null : t(NAME_PROBLEM_KEY[problem])
      },
    })
    return value === null ? null : value.trim()
  }

  async function onCreate(): Promise<void> {
    const name = await askName(
      t('lockAccess.create.title'),
      t('lockAccess.create.confirm'),
      '',
      t('lockAccess.create.message'),
    )
    if (name === null) return
    await run(() => createUser.mutateAsync({ deviceId, name, enabled: true }))
  }

  async function onRename(user: LockUser): Promise<void> {
    const name = await askName(
      t('lockAccess.rename.title', { name: nameOf(user) }),
      t('lockAccess.rename.confirm'),
      user.name ?? '',
    )
    if (name === null) return
    await run(() => renameUser.mutateAsync({ deviceId, userIndex: user.userIndex, name }))
  }

  const giveName = (user: LockUser, assignment: LockUserAssignment | null) =>
    run(
      () => setUserName.mutateAsync({ deviceId, userIndex: user.userIndex, assignment }),
      'lockAccess.who.accountGone',
    )

  async function submitPin(user: LockUser, pin: string): Promise<void> {
    try {
      await run(() =>
        setCredential.mutateAsync({ deviceId, userIndex: user.userIndex, kind: 'pin', pin }),
      )
    } finally {
      setCredential.reset()
    }
  }

  const data = status.data
  const rows = data?.users ?? []
  const unnamed = unnamedCount(rows, names)
  const latestUser = latestUserIndex(rows, activity, live.latest)

  const columns = useMemo<readonly DataColumn<LockUser>[]>(() => {
    const actionsOf = (
      user: LockUser,
      table: Parameters<DataColumn<LockUser>['render']>[2],
    ): readonly KebabMenuItem[] => {
      const name = nameOf(user)
      const kindLabel = (k: LockCredentialKind) => t(CREDENTIAL_KIND_KEY[k])
      return [
        ...(names.status === 'ready'
          ? [
              {
                id: 'who',
                label: t('lockAccess.action.who'),
                icon: UserPen,
                onClick: () => setNaming(user),
              },
            ]
          : []),
        ...(namingOf(names, user.userIndex) === null
          ? []
          : [
              {
                id: 'forget-name',
                label: t('lockAccess.action.forgetName'),
                icon: UserX,
                onClick: () => void giveName(user, null),
              },
            ]),
        {
          id: 'rename',
          label: t('lockAccess.action.rename'),
          icon: Pencil,
          separatorBefore: true,
          onClick: () => void onRename(user),
        },
        {
          id: 'pin',
          label: t('lockAccess.action.setPin'),
          icon: KeyRound,
          onClick: () => setPinFor(user),
        },
        {
          id: 'toggle',
          label: user.enabled ? t('lockAccess.action.disable') : t('lockAccess.action.enable'),
          icon: user.enabled ? PowerOff : Power,
          onClick: () =>
            void run(() =>
              setUserEnabled.mutateAsync({
                deviceId,
                userIndex: user.userIndex,
                enabled: !user.enabled,
              }),
            ),
        },
        ...user.credentials.map(
          (c, i): KebabMenuItem => ({
            id: `clear-${c.kind}-${c.index}`,
            label: t('lockAccess.action.clear', { kind: kindLabel(c.kind) }),
            icon: X,
            danger: true,
            separatorBefore: i === 0,
            onClick: () =>
              void table.destructive(user, {
                title: t('lockAccess.clear.title', { kind: kindLabel(c.kind), name }),
                message: t('lockAccess.clear.message'),
                confirmLabel: t('lockAccess.clear.confirm'),
                run: () =>
                  run(() =>
                    clearCredential.mutateAsync({
                      deviceId,
                      userIndex: user.userIndex,
                      kind: c.kind,
                      index: c.index,
                    }),
                  ),
              }),
          }),
        ),
        {
          id: 'delete',
          label: t('lockAccess.action.delete'),
          icon: Trash2,
          danger: true,
          separatorBefore: true,
          onClick: () =>
            void table.destructive(user, {
              title: t('lockAccess.delete.title', { name }),
              message: t('lockAccess.delete.message', { name }),
              confirmLabel: t('lockAccess.delete.confirm'),
              run: () => run(() => deleteUser.mutateAsync({ deviceId, userIndex: user.userIndex })),
            }),
        },
      ]
    }

    return [
      {
        key: 'user',
        mobile: 'primary',
        header: t('lockAccess.col.user'),
        sortValue: (u) => nameOf(u).toLowerCase(),
        render: (u) => (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="max-w-full truncate font-medium text-foreground" title={nameOf(u)}>
              {nameOf(u)}
            </span>
            {u.readOnly === true && (
              <Badge variant="default" className="whitespace-nowrap">
                {t('lockAccess.readOnly')}
              </Badge>
            )}
            {names.status === 'ready' && personLabel(u, names).kind === 'slot' && (
              <Button
                size="sm"
                variant="secondary"
                className="whitespace-nowrap"
                type="button"
                disabled={busy}
                onClick={() => setNaming(u)}
                data-testid={`lock-who-${u.userIndex}`}
              >
                {t('lockAccess.action.whoIsThis')}
              </Button>
            )}
          </div>
        ),
      },
      {
        key: 'seen',
        mobile: 'detail',
        header: t('lockAccess.col.seen'),
        sortValue: (u) => {
          const seen = userActivity(u.userIndex, activity, live.latest)
          return seen.kind === 'seen' ? seen.at : 0
        },
        render: (u) =>
          userActivity(u.userIndex, activity, live.latest).kind === 'pending' ? (
            <Skeleton className="h-4 w-24" />
          ) : (
            <span
              className="flex flex-wrap items-center gap-1.5 text-foreground-muted"
              data-testid={`lock-seen-${u.userIndex}`}
            >
              {activityText(u)}
              {latestUser === u.userIndex && (
                <Badge variant="info">{t('lockAccess.seen.latest')}</Badge>
              )}
            </span>
          ),
      },
      {
        key: 'credentials',
        mobile: 'detail',
        header: t('lockAccess.col.credentials'),
        notSortableReason: t('lockAccess.col.credentials'),
        nowrap: false,
        render: (u) =>
          u.credentials.length === 0 ? (
            <span className="text-foreground-subtle">{t('lockAccess.noCredentials')}</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {u.credentials.map((c) => (
                <Badge key={`${c.kind}-${c.index}`} variant="info">
                  {t(CREDENTIAL_KIND_KEY[c.kind])}
                </Badge>
              ))}
            </div>
          ),
      },
      {
        key: 'status',
        mobile: 'keep',
        header: t('lockAccess.col.status'),
        sortValue: (u) => (u.enabled ? 1 : 0),
        render: (u) => (
          <Badge variant={u.enabled ? 'success' : 'default'}>
            {u.enabled ? t('lockAccess.enabled') : t('lockAccess.disabled')}
          </Badge>
        ),
      },
      {
        key: 'actions',
        mobile: 'keep',
        header: t('lockAccess.col.actions'),
        align: 'right',
        width: 'w-12',
        notSortableReason: t('lockAccess.col.actions'),
        render: (u, _i, table) => (
          <KebabMenu
            items={actionsOf(u, table)}
            title={t('lockAccess.rowActions', { name: nameOf(u) })}
            triggerClassName={busy ? 'pointer-events-none opacity-50' : undefined}
          />
        ),
      },
    ]
    // The handlers close over stable mutation objects; the table is rebuilt with the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    t,
    deviceId,
    busy,
    data,
    userNames.data,
    userNames.isError,
    history.data,
    history.isError,
    live.latest,
  ])

  const refreshed = refreshedState(data?.refreshedAt ?? null)
  const refreshButton = (
    <Button
      size="sm"
      variant="secondary"
      type="button"
      disabled={busy}
      onClick={() => void refresh()}
      data-testid="lock-refresh"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <RefreshCw className="h-3.5 w-3.5" aria-hidden />
      )}
      {busy ? t('lockAccess.refreshing') : t('lockAccess.refresh')}
    </Button>
  )

  if (status.status === 'error') {
    return (
      <ErrorBox
        title={t('lockAccess.loadError')}
        message={status.error.message}
        onRetry={() => void status.refetch()}
      />
    )
  }

  return (
    <SectionCard
      headingId="lock-access-heading"
      title={t('lockAccess.title')}
      icon={KeyRound}
      testId="lock-access"
      actions={
        data?.supported === false ? undefined : (
          <Button
            size="sm"
            type="button"
            disabled={busy || data === undefined}
            onClick={() => void onCreate()}
            data-testid="lock-add-user"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden />
            {t('lockAccess.addUser')}
          </Button>
        )
      }
    >
      <div className="space-y-3 p-3">
        <p className="text-xs text-foreground-muted">{t('lockAccess.subtitle')}</p>
        {notice !== null && (
          <ErrorBox
            message={notice.text}
            {...(notice.offerRefresh ? { action: refreshButton } : {})}
          />
        )}
        {data?.supported === true && names.status === 'error' && (
          <ErrorBox
            message={t('lockAccess.namesFailed')}
            onRetry={() => void userNames.refetch()}
          />
        )}
        {data?.supported === true && unnamed > 0 && (
          <p
            className="rounded-md border border-info/40 bg-info/10 px-3 py-2 text-xs text-foreground"
            role="status"
            data-testid="lock-unnamed-notice"
          >
            {t('lockAccess.unnamedNotice', { count: unnamed })}
          </p>
        )}
        {data === undefined ? (
          <div className="flex items-center gap-2 py-2 text-xs text-foreground-subtle">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {t('lockAccess.refreshing')}
          </div>
        ) : data.supported === false ? (
          <p className="text-xs text-foreground-muted">{t('lockAccess.unsupported')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {notice?.offerRefresh === true ? null : refreshButton}
              <span className="text-xs text-foreground-subtle" data-testid="lock-last-read">
                {refreshed.kind === 'never'
                  ? t('lockAccess.neverRead')
                  : t('lockAccess.lastRead', { when: formatRelativeTime(refreshed.at) })}
                {' · '}
                {data.maxUsers === null
                  ? t('lockAccess.countOnly', { count: rows.length })
                  : t('lockAccess.capacity', { count: rows.length, max: data.maxUsers })}
              </span>
            </div>
            <p className="text-caption text-foreground-subtle">{t('lockAccess.refreshHint')}</p>
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(u) => u.userIndex}
              maxBodyHeight={TABLE_SCROLL_MAX_H}
              emptyMessage={
                refreshed.kind === 'never'
                  ? t('lockAccess.emptyNeverRead')
                  : t('lockAccess.emptyNone')
              }
            />
          </>
        )}
      </div>
      {naming !== null && (
        <NameUserDialog
          userName={nameOf(naming)}
          activity={t('lockAccess.who.lastSeen', { seen: activityText(naming) })}
          assignment={namingOf(names, naming.userIndex)?.assignment ?? null}
          onSubmit={async (assignment) => {
            await giveName(naming, assignment)
          }}
          onClose={() => setNaming(null)}
        />
      )}
      {pinFor !== null && (
        <SetPinDialog
          userName={nameOf(pinFor)}
          onSubmit={(pin) => submitPin(pinFor, pin)}
          onClose={() => setPinFor(null)}
        />
      )}
    </SectionCard>
  )
}
