/**
 * UserDetailScreen — one person: who they are, their role, the permissions the hub's addons declare
 * with their state for this person, and their login sessions. A pushed screen. A role change and a
 * permission change are each one write behind a confirmation that names it; which devices a viewer
 * sees is edited on the web and only summarised here.
 */
import React from 'react'
import {
  DataListRow,
  EmptyState,
  KeyValueCard,
  Section,
  useConfirm,
  useNotice,
  useT,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import {
  ActionRow,
  Note,
  ReadGate,
  Screen,
  ScreenBody,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import {
  buildGrantGroups,
  dayText,
  deviceAccessOf,
  grantsAfterToggle,
  roleChangeOf,
  roleOf,
  sessionsOfUser,
  type DeviceAccess,
  type GrantGroup,
  type GrantRow,
} from './access-model.js'
import { SessionRows } from './SessionRows.js'
import { errorText, useSetUserAccess, useSetUserAdmin, type AccessData } from './system-api.js'
import type { GrantItem, UserSummary } from './system-schemas.js'
import { GLYPH, WIDE_GLYPH } from '../shared/glyphs.js'

export interface UserDetailScreenProps {
  readonly userId: string
  readonly data: AccessData
  readonly onBack: () => void
}

function deviceAccessText(access: DeviceAccess, t: Translate): string {
  if (access.kind === 'devices') return t('system.user.devices.some', { count: access.count })
  return t(`system.user.devices.${access.kind}`)
}

function userItems(user: UserSummary, t: Translate): readonly KeyValueItem[] {
  const yesNo = (value: boolean): string => t(value ? 'system.user.yes' : 'system.user.no')
  return [
    { key: 'username', label: t('system.user.username'), value: user.username },
    { key: 'email', label: t('system.user.email'), value: user.email },
    {
      key: 'role',
      label: t('system.user.role'),
      value: t(`system.access.role.${roleOf(user)}`),
    },
    {
      key: 'devices',
      label: t('system.user.devices'),
      value: deviceAccessText(deviceAccessOf(user), t),
    },
    {
      key: 'password',
      label: t('system.user.passwordSignIn'),
      value: yesNo(user.hasPassword),
    },
    {
      key: 'totp',
      label: t('system.user.twoFactor'),
      value: yesNo(user.totpEnabled),
    },
    {
      key: 'created',
      label: t('system.user.created'),
      value: dayText(user.createdAt),
    },
  ]
}

interface UserWriteProps {
  readonly user: UserSummary
  /** Called after a write was answered, to read the people again. */
  readonly onChanged: () => void
}

/** The other role, as one confirmed action: the admin flag, then the access that goes with it. */
function RoleAction({ user, onChanged }: UserWriteProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const setAdmin = useSetUserAdmin()
  const setAccess = useSetUserAccess()
  const change = roleChangeOf(user)
  const name = user.displayName ?? user.username
  if (change === null) {
    return (
      <Note>
        {t(user.isAdmin ? 'system.user.roleUnreadable' : 'system.user.roleNeedsPassword')}
      </Note>
    )
  }
  const onPress = async (): Promise<void> => {
    const ok = await confirm({
      title: t(`system.user.roleTitle.${change.role}`, { name }),
      message: t(`system.user.roleMessage.${change.role}`),
      confirmLabel: t(`system.user.makeRole.${change.role}`),
      destructive: true,
    })
    if (!ok) return
    try {
      await setAdmin.mutateAsync({ id: user.id, isAdmin: change.isAdmin })
      await setAccess.mutateAsync({ userId: user.id, access: change.access })
    } catch (err) {
      notice({
        title: t('system.user.roleFailed', { name }),
        message: errorText(err),
      })
    }
    onChanged()
  }
  return (
    <Section title={t('system.user.role')}>
      <ActionRow
        label={t(`system.user.makeRole.${change.role}`)}
        glyph={change.isAdmin ? GLYPH.makeAdmin : GLYPH.makeViewer}
        disabled={setAdmin.isPending || setAccess.isPending}
        onPress={() => void onPress()}
      />
    </Section>
  )
}

interface PermissionsProps extends UserWriteProps {
  readonly groups: readonly GrantGroup[]
  readonly grants: readonly GrantItem[]
}

/** A viewer's permissions by app. Pressing one asks, then stores the person's whole access once. */
function Permissions({ user, groups, grants, onChanged }: PermissionsProps): React.JSX.Element {
  const t = useAdminT()
  const hostT = useT()
  const confirm = useConfirm()
  const notice = useNotice()
  const setAccess = useSetUserAccess()
  const name = user.displayName ?? user.username

  const onToggle = async (row: GrantRow, label: string): Promise<void> => {
    const ok = await confirm({
      title: t(row.on ? 'system.user.revokeTitle' : 'system.user.grantTitle', {
        label,
        name,
      }),
      message: t('system.user.grantMessage'),
      confirmLabel: t(row.on ? 'system.user.revoke' : 'system.user.grant'),
      destructive: row.on,
    })
    if (!ok) return
    try {
      await setAccess.mutateAsync({
        userId: user.id,
        access: { kind: 'grants', items: grantsAfterToggle(grants, row) },
      })
    } catch (err) {
      notice({
        title: t('system.user.grantFailed', { label }),
        message: errorText(err),
      })
    }
    onChanged()
  }
  const renderRow = (row: GrantRow): React.JSX.Element => {
    const label = hostT(row.entry.labelKey, row.entry.labelFallback)
    return (
      <DataListRow
        key={row.entry.id}
        title={label}
        subtitle={row.entry.id}
        values={[t(row.on ? 'system.user.allowed' : 'system.user.denied')]}
        badges={row.overridden ? [{ label: t('system.user.custom'), tone: 'info' }] : undefined}
        status={row.on ? 'success' : 'neutral'}
        statusGlyph={row.on ? GLYPH.permissionOn : GLYPH.permissionOff}
        statusLabel={t(row.on ? 'system.user.allowed' : 'system.user.denied')}
        onPress={setAccess.isPending ? undefined : () => void onToggle(row, label)}
      />
    )
  }

  if (groups.length === 0) return <Note>{t('system.user.noPermissions')}</Note>
  return (
    <>
      {groups.map((group) => (
        <Section
          key={group.appId}
          title={
            group.root === null
              ? group.appId
              : hostT(group.root.entry.labelKey, group.root.entry.labelFallback)
          }
        >
          {group.root === null ? null : renderRow(group.root)}
          {group.features.map(renderRow)}
        </Section>
      ))}
    </>
  )
}

function UserBody({
  user,
  data,
}: {
  readonly user: UserSummary
  readonly data: AccessData
}): React.JSX.Element {
  const t = useAdminT()
  const catalog = known(data.catalog.state)
  const roleOverrides = known(data.roleOverrides.state)
  const { grants } = user
  return (
    <>
      {user.disabled ? <Note tone="warning">{t('system.user.disabledNote')}</Note> : null}
      {user.breakGlass ? <Note>{t('system.user.breakGlassNote')}</Note> : null}
      <KeyValueCard title={t('system.user.details')} items={userItems(user, t)} />
      <RoleAction user={user} onChanged={data.reloadAll} />
      {user.isAdmin ? (
        <Note>{t('system.user.adminHasAll')}</Note>
      ) : grants === null ? (
        <Note tone="warning">{t('system.user.grantsUnreadable')}</Note>
      ) : (
        <ReadGate read={data.catalog} label={t('system.user.permissions')} compact skeletons={2}>
          {() =>
            catalog === null || roleOverrides === null ? (
              <ReadGate read={data.roleOverrides} label={t('system.user.permissions')} compact>
                {() => null}
              </ReadGate>
            ) : (
              <Permissions
                user={user}
                grants={grants}
                groups={buildGrantGroups(catalog, roleOverrides, grants)}
                onChanged={data.reloadAll}
              />
            )
          }
        </ReadGate>
      )}
      <ReadGate read={data.sessions} label={t('system.access.sessions')} compact>
        {(sessions) => {
          const own = sessionsOfUser(sessions, user.id)
          return own.length === 0 ? (
            <Note>{t('system.user.noSessions')}</Note>
          ) : (
            <SessionRows
              title={t('system.access.sessions')}
              sessions={own}
              onChanged={data.sessions.reload}
            />
          )
        }}
      </ReadGate>
    </>
  )
}

export function UserDetailScreen({
  userId,
  data,
  onBack,
}: UserDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  usePushedScreen(onBack)
  const refresh = useRefreshAction(data.reloadAll)
  const user = known(data.users.state)?.find((u) => u.id === userId) ?? null
  return (
    <Screen
      title={user === null ? t('system.user.title') : (user.displayName ?? user.username)}
      onBack={onBack}
      actions={[refresh]}
    >
      <ScreenBody>
        <ReadGate read={data.users} label={t('system.access.users')} skeletons={3}>
          {() =>
            user === null ? (
              <EmptyState
                icon={WIDE_GLYPH.person}
                title={t('system.user.goneTitle')}
                action={{
                  label: t('system.user.backToAccess'),
                  onPress: onBack,
                }}
              />
            ) : (
              <UserBody user={user} data={data} />
            )
          }
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}
