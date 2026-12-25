/** What an automatic list or a computed value draws while the hub has not worked it out. */
import type { ResolvedWidget } from '@dominevo/types'
import { ArrowUpCircle, CircleSlash, RefreshCw, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type AutoRead, useAutoWidgets } from '../data/auto-widgets'
import { MissingTile, NotReadLink, Waiting } from './TileCard'

export interface AutoStateProps {
  readonly read: Exclude<AutoRead, { status: 'ok' }> | null
  readonly name: string
}

/** `read` null = the hub answered that what is stored cannot be worked out. */
export function AutoState({ read, name }: AutoStateProps): ReactNode {
  const { t } = useTranslation()
  const { reload } = useAutoWidgets()
  switch (read?.status) {
    case 'pending':
      return <Waiting />
    case 'failed':
      return <MissingTile icon={RefreshCw} name={name} line={<NotReadLink onPress={reload} />} />
    case 'needs-update':
      return (
        <MissingTile icon={ArrowUpCircle} name={name} line={t('dashboards.auto.hubNeedsUpdate')} />
      )
    case undefined:
      return (
        <MissingTile icon={CircleSlash} name={name} line={t('dashboards.auto.notUnderstood')} />
      )
  }
}

/** The answer when it is of this kind. */
export function answerOf<K extends ResolvedWidget['kind']>(
  read: AutoRead,
  kind: K,
): Extract<ResolvedWidget, { kind: K }> | null {
  if (read.status !== 'ok') return null
  const isKind = (one: ResolvedWidget): one is Extract<ResolvedWidget, { kind: K }> =>
    one.kind === kind
  return isKind(read.answer) ? read.answer : null
}

export function NotAllRead({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p className="flex items-center gap-1.5 text-xs leading-4 text-foreground-muted">
      <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
      {children}
    </p>
  )
}

/** Under an answer that could not be read again. */
export function MayBeOld(): ReactNode {
  const { t } = useTranslation()
  return <NotAllRead>{t('dashboards.auto.old')}</NotAllRead>
}
