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
import { Loader2, Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface RunNowDialogProps {
  readonly automationName: string
  readonly running: boolean
  readonly onRun: (evaluateConditions: boolean) => void
  readonly onCancel: () => void
}

export function RunNowDialog({ automationName, running, onRun, onCancel }: RunNowDialogProps) {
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
        <label className="flex items-start gap-2 text-sm text-foreground">
          <Checkbox
            checked={evaluate}
            onChange={(event) => setEvaluate(event.target.checked)}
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
        <DialogFooter className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button disabled={running} onClick={() => onRun(evaluate)}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{' '}
            {t('automation.runNow.run', 'Run now')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
