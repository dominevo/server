/** The keys of the remote of a player, in the sheet: a press sends the command of the key. */
import type { RemoteLayoutButton } from '@dominevo/types'
import {
  RemoteGrid,
  type RemoteGridPlacement,
  Skeleton,
  SourceSelectKey,
  useTrpcClient,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SAFETY_READ_MS } from '../data/safety-read'
import { NOT_READY_RETRY } from '../data/read-errors'
import { sendNow } from '../admin/send-now'
import { NotReadLink } from '../widgets/TileLink'
import { useProblem } from '../widgets/use-tile-commands'
import { callProblem } from './call-problem'

export interface DetailRemoteProps {
  readonly callerId: string
  readonly deviceId: number
  readonly name: string
  readonly connected: boolean
}

export function DetailRemote(props: DetailRemoteProps): ReactNode {
  const { callerId, deviceId, name, connected } = props
  const { t } = useTranslation()
  const client = useTrpcClient()
  const { text: problem, tell } = useProblem()
  const remote = useQuery({
    queryKey: ['dashboards', callerId, 'remote', deviceId],
    networkMode: 'always',
    ...NOT_READY_RETRY,
    queryFn: async () => {
      const [layout, described] = await Promise.all([
        client.remote.getLayout.query({ deviceId }),
        client.mediaPlayerCommands.describe.query({ deviceId }),
      ])
      return { layout, described }
    },
  })
  // Only the word on the key of the sources: the keys work without it.
  const assumed = useQuery({
    queryKey: ['dashboards', callerId, 'remote-assumed', deviceId],
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    ...NOT_READY_RETRY,
    queryFn: () => client.remote.getAssumedStatus.query({ deviceId }),
  })

  if (!remote.data) {
    if (remote.isPending) return <Skeleton className="mb-3 h-64 w-full" />
    return (
      <p className="pb-3 text-sm text-foreground-muted">
        <NotReadLink onPress={() => void remote.refetch()} />
      </p>
    )
  }
  const { layout, described } = remote.data
  if (layout === null) {
    return (
      <p className="pb-3 text-sm text-foreground-muted">{t('dashboards.detail.remote.none')}</p>
    )
  }
  const bound = new Set(
    described.roles.filter(({ resolution }) => resolution !== 'absent').map(({ role }) => role),
  )

  const press = async (id: string): Promise<void> => {
    const role = layout.buttons.find((one) => one.id === id)?.role
    if (role === undefined || !bound.has(role)) return
    tell(null)
    try {
      const result = await sendNow((signal) =>
        client.remote.sendCommand.mutate({ deviceId, role, repeat: 1 }, { signal }),
      )
      if (result.status === 'refused') {
        tell(t(`remote.test.refused.${result.reason}`, { detail: result.detail ?? '' }))
      }
    } catch (error) {
      tell(callProblem(error, t))
    }
  }
  const sourceKey = (button: RemoteLayoutButton, placement: RemoteGridPlacement): ReactNode => (
    <SourceSelectKey
      deviceId={deviceId}
      button={button}
      sources={described.sources}
      current={assumed.data?.source ?? ''}
      placement={placement}
    />
  )
  return (
    <div className="flex flex-col gap-2 pb-3">
      <fieldset
        disabled={!connected}
        data-testid="detail-remote"
        className="mx-auto w-full min-w-0 max-w-xs disabled:opacity-60"
      >
        <RemoteGrid
          grid={layout}
          label={t('dashboards.detail.remote.title', { name })}
          boundRoles={bound}
          onSelect={(id) => void press(id)}
          renderWidget={sourceKey}
        />
      </fieldset>
      {problem !== null && (
        <p role="alert" className="text-center text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  )
}
