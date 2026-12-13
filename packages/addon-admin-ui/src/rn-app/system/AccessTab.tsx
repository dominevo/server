/**
 * AccessTab — the people who can sign in to the hub, and every login session. A person opens as a
 * pushed screen with their role and permissions; the toolbar's plus creates a viewer account.
 */
import React, { useState } from 'react'
import {
  DataListRow,
  EmptyState,
  Section,
  type DataListRowBadge,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { ReadGate, Screen, ScreenBody, useRefreshAction } from '../shared/AdminUi.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { roleOf, sortSessions } from './access-model.js'
import { CreateUserSheet } from './CreateUserSheet.js'
import { SessionRows } from './SessionRows.js'
import type { AccessData } from './system-api.js'
import type { UserSummary } from './system-schemas.js'
import { BAR_GLYPH, GLYPH, WIDE_GLYPH } from '../shared/glyphs.js'

export interface AccessTabProps {
  /** The section's tab strip, drawn under the toolbar. */
  readonly tabs: React.ReactNode
  readonly data: AccessData
  readonly onOpenUser: (userId: string) => void
}

function userBadges(user: UserSummary, t: Translate): readonly DataListRowBadge[] {
  const role: DataListRowBadge = {
    label: t(`system.access.role.${roleOf(user)}`),
    tone: user.isAdmin ? 'info' : 'neutral',
    ...(user.isAdmin ? { icon: BAR_GLYPH.admin } : {}),
  }
  return [
    role,
    ...(user.disabled ? [{ label: t('system.access.disabled'), tone: 'warning' as const }] : []),
    ...(user.breakGlass ? [{ label: t('system.access.breakGlass'), muted: true }] : []),
  ]
}

export function AccessTab({ tabs, data, onOpenUser }: AccessTabProps): React.JSX.Element {
  const t = useAdminT()
  const [creating, setCreating] = useState(false)
  const refresh = useRefreshAction(data.reloadAll)
  const add: KitHeaderAction = {
    id: 'add-user',
    icon: BAR_GLYPH.add,
    label: t('system.newUser.title'),
    onPress: () => setCreating(true),
  }
  const users = known(data.users.state) ?? []
  const ownerName = (userId: string): string => {
    const user = users.find((u) => u.id === userId)
    return user === undefined ? userId : (user.displayName ?? user.username)
  }

  return (
    <Screen title={t('system.title')} actions={[add, refresh]}>
      {tabs}
      <ScreenBody>
        <ReadGate read={data.users} label={t('system.access.users')} skeletons={3}>
          {(list) =>
            list.length === 0 ? (
              <EmptyState
                icon={WIDE_GLYPH.people}
                title={t('system.access.noUsersTitle')}
                action={{
                  label: t('system.newUser.title'),
                  onPress: () => setCreating(true),
                }}
              />
            ) : (
              <Section title={t('system.access.users')}>
                {list.map((user) => (
                  <DataListRow
                    key={user.id}
                    title={user.displayName ?? user.username}
                    subtitle={user.email ?? user.username}
                    thumbnail={{
                      glyph: user.isAdmin ? GLYPH.admin : GLYPH.user,
                    }}
                    badges={userBadges(user, t)}
                    dimmed={user.disabled}
                    onPress={() => onOpenUser(user.id)}
                  />
                ))}
              </Section>
            )
          }
        </ReadGate>
        <ReadGate read={data.sessions} label={t('system.access.sessions')} compact skeletons={2}>
          {(sessions) =>
            sessions.length === 0 ? (
              <EmptyState icon={BAR_GLYPH.devices} title={t('system.sessions.emptyTitle')} />
            ) : (
              <SessionRows
                title={t('system.access.sessions')}
                sessions={sortSessions(sessions)}
                ownerName={ownerName}
                onChanged={data.sessions.reload}
              />
            )
          }
        </ReadGate>
      </ScreenBody>
      <CreateUserSheet
        visible={creating}
        onClose={() => setCreating(false)}
        onCreated={data.users.reload}
      />
    </Screen>
  )
}
