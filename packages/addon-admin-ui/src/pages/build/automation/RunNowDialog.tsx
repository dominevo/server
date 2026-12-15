/**
 * Asks how to run an automation by hand (planning#1265): the trigger is always
 * skipped, whether the conditions are judged is the operator's choice. Default ON:
 * running past a false condition is the deliberate act, not the default one.
 */

import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@dominevo/ui-library'
import { CheckCircle2, Loader2, Play, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ManualRunWatch } from './manual-run-watch'

export interface RunNowDialogProps {
  readonly automationName: string
  readonly running: boolean
  /** Set once the request was accepted: what the history has shown since. Absent = still choosing. */
  readonly watch?: ManualRunWatch
  readonly onRun: (evaluateConditions: boolean) => void
  readonly onCancel: () => void
}

export function RunNowDialog({
  automationName,
  running,
  watch,
  onRun,
  onCancel,
}: RunNowDialogProps) {
  const { t } = useTranslation()
  const [evaluate, setEvaluate] = useState(true)
  const title = t('automation.runNow.title', 'Run {{name}} now', { name: automationName })
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(
              'automation.runNow.description',
              'The trigger is skipped and the actions run now. The run is recorded in the history as a manual run.',
            )}
          </DialogDescription>
        </DialogHeader>
        {watch === undefined ? (
          <ChooseBody evaluate={evaluate} onChange={setEvaluate} />
        ) : (
          <WatchBody watch={watch} />
        )}
        <DialogFooter className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {watch === undefined ? t('common.cancel', 'Cancel') : t('common.close', 'Close')}
          </Button>
          {watch === undefined ? (
            <Button disabled={running} onClick={() => onRun(evaluate)}>
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}{' '}
              {t('automation.runNow.run', 'Run now')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface ChooseBodyProps {
  readonly evaluate: boolean
  readonly onChange: (value: boolean) => void
}

function ChooseBody({ evaluate, onChange }: ChooseBodyProps) {
  const { t } = useTranslation()
  return (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <Checkbox
        checked={evaluate}
        onChange={(event) => onChange(event.target.checked)}
        aria-label={t('automation.runNow.evaluateConditions', 'Evaluate the conditions')}
        className="mt-0.5 accent-primary"
      />
      <span>
        {t('automation.runNow.evaluateConditions', 'Evaluate the conditions')}
        <span className="block text-xs text-foreground-subtle">
          {t(
            'automation.runNow.evaluateHint',
            'When a condition is false the actions do not run, and the history says which one. Untick it to run the actions regardless.',
          )}
        </span>
      </span>
    </label>
  )
}

function WatchBody({ watch }: { readonly watch: ManualRunWatch }) {
  const { t } = useTranslation()
  if (watch === 'seen') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-foreground">
        <CheckCircle2 className="h-4 w-4 text-success" />
        {t('automation.runNow.seen', 'The run is in the history.')}
      </p>
    )
  }
  if (watch === 'missing') {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm text-foreground">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        {t(
          'automation.runNow.missing',
          'No run appeared in the history. The request was accepted but the automation did not answer: it may be busy or restarting. Open its history and try again.',
        )}
      </p>
    )
  }
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {t('automation.runNow.waiting', 'Requested. Waiting for the run to appear in the history…')}
    </p>
  )
}
