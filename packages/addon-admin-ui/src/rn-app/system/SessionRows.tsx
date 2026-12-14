/**
 * SessionRows — login sessions as rows: the client, when it was last used, and Sign out behind a
 * confirmation. The session this app itself uses is marked and cannot be ended from here. A session's
 * token is never part of what the hub lists, and nothing here shows one.
 */
import React from 'react'
import { DataListRow, Section, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { durationText } from '../shared/format.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { secondsSince } from './access-model.js'
import { errorText, useRevokeSession } from './system-api.js'
import type { LoginSession } from './system-schemas.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'

export interface SessionRowsProps {
  readonly title: string
  /** In the order to draw them. */
  readonly sessions: readonly LoginSession[]
  /** The name to show for a session's owner; absent on a single person's screen. */
  readonly ownerName?: (userId: string) => string
  /** Called after a session was ended, to read the sessions again. */
  readonly onChanged: () => void
}

function usedText(session: LoginSession, t: Translate): string {
  if (session.lastUsedAt === null) return t('system.sessions.neverUsed')
  const ago = durationText(secondsSince(session.lastUsedAt, Date.now()))
  return ago === null ? t('system.sessions.neverUsed') : t('system.sessions.usedAgo', { ago })
}

export function SessionRows({
  title,
  sessions,
  ownerName,
  onChanged,
}: SessionRowsProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const revoke = useRevokeSession()

  const onRevoke = async (session: LoginSession, name: string): Promise<void> => {
    const ok = await confirm({
      title: t('system.sessions.revokeTitle', { name }),
      message: t('system.sessions.revokeMessage'),
      confirmLabel: t('system.sessions.revoke'),
      destructive: true,
    })
    if (!ok) return
    try {
      await revoke.mutateAsync({ id: session.id })
    } catch (err) {
      notice({
        title: t('system.sessions.revokeFailed'),
        message: errorText(err),
      })
    }
    onChanged()
  }

  return (
    <Section title={title}>
      {sessions.map((session) => {
        const name = session.client ?? session.method
        const owner = ownerName === undefined ? null : ownerName(session.userId)
        const parts = [owner, session.ip, usedText(session, t)].filter(
          (part): part is string => part !== null,
        )
        return (
          <DataListRow
            key={session.id}
            title={name}
            subtitle={parts.join(' · ')}
            thumbnail={{ glyph: GLYPH.session }}
            values={[session.method]}
            badges={
              session.current
                ? [
                    {
                      label: t('system.sessions.current'),
                      tone: 'info',
                      icon: BAR_GLYPH.current,
                    },
                  ]
                : undefined
            }
            menu={
              session.current
                ? undefined
                : [
                    {
                      id: 'revoke',
                      label: t('system.sessions.revoke'),
                      icon: BAR_GLYPH.remove,
                      destructive: true,
                      onPress: () => void onRevoke(session, name),
                    },
                  ]
            }
          />
        )
      })}
    </Section>
  )
}
