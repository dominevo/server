/**
 * NodeActions — restart the node, or update its server. Both are one-shot actions behind a confirmation
 * that names the node; the update is then followed as a job until the node runs the new version.
 * An action with nothing to do is not drawn: no update row without a newer version.
 */
import React, { useEffect } from 'react'
import { JobProgress, Section, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { ActionRow } from '../shared/AdminUi.js'
import { GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { nodeRouting, useRestartServer } from './home-api.js'
import { serverUpdateTarget } from './health-model.js'
import { parseServerActionResult, type ServerStatus } from './home-schemas.js'
import { isJobRunning } from './update-job-model.js'
import type { NodeUpdateJob } from './use-node-update-job.js'

export interface NodeActionsProps {
  readonly nodeName: string
  /** `null` is the hub. */
  readonly routedId: string | null
  readonly status: ServerStatus
  readonly update: NodeUpdateJob
  /** Called after an action was answered, to read the node's status again. */
  readonly onDone: () => void
}

export function NodeActions({
  nodeName,
  routedId,
  status,
  update,
  onDone,
}: NodeActionsProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const restart = useRestartServer()
  const { observe, job } = update
  const busy = isJobRunning(job) || restart.isPending
  const target =
    status.pendingVersion === null && status.updateAvailable ? serverUpdateTarget(status) : null

  useEffect(() => {
    observe(status)
  }, [observe, status])

  const onRestart = async (): Promise<void> => {
    const ok = await confirm({
      title: t('home.actions.restartTitle', { node: nodeName }),
      message: t('home.actions.restartMessage'),
      confirmLabel: t('home.actions.restart'),
      destructive: true,
    })
    if (!ok) return
    try {
      const result = parseServerActionResult(await restart.mutateAsync(nodeRouting(routedId) ?? {}))
      if (result === null || !result.accepted) {
        notice({
          title: t('home.actions.restartRefused', { node: nodeName }),
          message: result?.message,
        })
      }
    } catch (err) {
      notice({
        title: t('home.actions.restartFailed', { node: nodeName }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
    onDone()
  }

  const onUpdate = async (version: string): Promise<void> => {
    const ok = await confirm({
      title: t('home.actions.updateTitle', { node: nodeName, version }),
      message: t('home.actions.updateMessage'),
      confirmLabel: t('home.actions.update'),
    })
    if (ok) update.start(version)
  }

  return (
    <>
      {job === null ? null : (
        <JobProgress
          title={t('home.actions.updateJob', { node: nodeName, version: job.target ?? '' })}
          state={job.state}
          onRetry={job.target === null ? undefined : () => update.start(job.target)}
        />
      )}
      <Section title={t('home.actions.title')}>
        {target === null ? null : (
          <ActionRow
            label={t('home.actions.updateTo', { version: target })}
            glyph={GLYPH.update}
            disabled={busy}
            onPress={() => void onUpdate(target)}
          />
        )}
        <ActionRow
          label={t('home.actions.restart')}
          glyph={GLYPH.restart}
          destructive
          disabled={busy}
          onPress={() => void onRestart()}
        />
      </Section>
    </>
  )
}
