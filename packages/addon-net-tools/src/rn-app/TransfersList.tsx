/**
 * TransfersList — the caller's host-to-host transfers (`netFiles.listTransfers`): what runs, what waits for an
 * answer about a name clash, what failed. Each action is one explicit press (cancel, retry, dismiss, resolve).
 * The list reloads by itself only while a transfer is still moving.
 */
import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { useNotice } from '@dominevo/viewer-kit'
import { ActionButton, Block, CardRow, Muted, Primary } from './NetUi.js'
import { useNetActions, useTransfers } from './net-api.js'
import { errorText } from './net-model.js'
import type { NetHostRow, NetTransferJobRow } from './net-schemas.js'
import { SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

const LIVE: readonly NetTransferJobRow['state'][] = ['planning', 'running', 'waiting', 'cancelling']
const POLL_MS = 3_000

export function TransfersList({
  hosts,
  active,
  revision = 0,
}: {
  readonly hosts: readonly NetHostRow[]
  /** False while the frame is hidden: nothing polls. */
  readonly active: boolean
  /** Changes when the caller started a transfer: the list reads again at once. */
  readonly revision?: number
}): React.JSX.Element {
  const t = useNetT()
  const notice = useNotice()
  const actions = useNetActions()
  const transfers = useTransfers(true)
  const jobs = transfers.data ?? []
  const moving = jobs.some((j) => LIVE.includes(j.state))
  const reload = transfers.reload
  useEffect(() => {
    if (revision > 0) reload()
  }, [revision, reload])
  useEffect(() => {
    if (!moving || !active) return
    const id = setInterval(reload, POLL_MS)
    return () => clearInterval(id)
  }, [moving, active, reload])

  const run = (call: () => Promise<{ readonly kind: string; readonly detail?: string }>): void => {
    call().then(
      (done) => {
        if (done.kind === 'refused')
          notice({ title: t('net.paste.failed'), message: done.detail ?? '' })
        reload()
      },
      (err: unknown) => notice({ title: t('net.paste.failed'), message: errorText(err) }),
    )
  }

  return (
    <Block title={t('net.tools.transfers')}>
      {transfers.error !== null ? (
        <CardRow first>
          <Muted text={`${t('net.tools.transfersFailed')}: ${transfers.error}`} />
        </CardRow>
      ) : jobs.length === 0 ? (
        <CardRow first>
          <Muted text={transfers.data === undefined ? '' : t('net.tools.noTransfers')} />
        </CardRow>
      ) : (
        jobs.map((job, index) => {
          const host =
            hosts.find((h) => h.id === job.destination.hostId)?.label ?? job.destination.hostId
          const total = Object.values(job.counts).reduce((a, b) => a + b, 0)
          const finished = !LIVE.includes(job.state)
          return (
            <CardRow key={job.jobId} first={index === 0}>
              <View style={styles.body}>
                <Primary
                  text={t('net.transfer.title', {
                    operation: t(`net.transfer.${job.operation}`),
                    host,
                  })}
                />
                <Muted
                  text={`${t(`net.transfer.state.${job.state}`)} · ${t('net.transfer.progress', { done: job.counts.done + job.counts.skipped, total })}`}
                />
                {job.counts.failed > 0 ? (
                  <Muted text={t('net.transfer.failedCount', { count: job.counts.failed })} />
                ) : null}
                {job.state === 'waiting' ? <Muted text={t('net.transfer.conflicts')} /> : null}
                <View style={styles.buttons}>
                  {job.state === 'waiting'
                    ? (['keep-both', 'replace', 'skip'] as const).map((resolution) => (
                        <ActionButton
                          key={resolution}
                          label={t(
                            `net.transfer.${resolution === 'keep-both' ? 'keepBoth' : resolution}`,
                          )}
                          onPress={() => run(() => actions.resolveConflicts(job.jobId, resolution))}
                        />
                      ))
                    : null}
                  {!finished && job.state !== 'cancelling' ? (
                    <ActionButton
                      label={t('net.transfer.cancel')}
                      tone="danger"
                      onPress={() => run(() => actions.cancelTransfer(job.jobId))}
                    />
                  ) : null}
                  {finished && job.counts.failed > 0 ? (
                    <ActionButton
                      label={t('net.transfer.retry')}
                      icon="refresh-cw"
                      onPress={() => run(() => actions.retryFailed(job.jobId))}
                    />
                  ) : null}
                  {finished ? (
                    <ActionButton
                      label={t('net.transfer.dismiss')}
                      onPress={() => run(() => actions.dismissTransfer(job.jobId))}
                    />
                  ) : null}
                </View>
              </View>
            </CardRow>
          )
        })
      )}
    </Block>
  )
}

const styles = StyleSheet.create({
  body: { flex: 1, gap: SPACING.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md, paddingTop: SPACING.sm },
})
