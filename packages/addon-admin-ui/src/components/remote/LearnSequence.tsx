/**
 * "Learn in sequence" (planning#1341): the Commands modal's body is taken over by
 * one key at a time — the roles this player cannot send yet. The operator presses
 * the key on the original remote, the default transmitter learns it, the code is
 * bound to the role in the modal's draft and the next role comes up. Skip leaves
 * a role as it is. Nothing is written here (the tab's Save writes the draft).
 */
import type { RemoteBinding } from '@dominevo/types'
import {
  Badge,
  Button,
  DialogBody,
  DialogHeader,
  DialogTitle,
  useIrTransmitterGetInfo,
  useIrTransmitterLearn,
} from '@dominevo/ui-library'
import { ArrowLeft } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bindingOfLearned } from './ir-library-model'

export interface LearnStep {
  readonly role: string
  readonly label: string
}

export interface LearnSequenceProps {
  readonly steps: readonly LearnStep[]
  /** The remote's default transmitter, the one that learns. */
  readonly transmitterId: number
  readonly onBind: (role: string, binding: RemoteBinding) => void
  readonly onBack: () => void
}

export function LearnSequence({
  steps,
  transmitterId,
  onBind,
  onBack,
}: LearnSequenceProps): ReactNode {
  const { t } = useTranslation()
  const [index, setIndex] = useState(0)
  const [learned, setLearned] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const info = useIrTransmitterGetInfo({ deviceId: transmitterId })
  const learn = useIrTransmitterLearn()
  // A learn that answers after the screen is gone binds nothing.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const step = steps[index]
  const advance = (): void => {
    setError(null)
    setIndex((i) => i + 1)
  }
  const run = (current: LearnStep): void => {
    setError(null)
    learn
      .mutateAsync({ deviceId: transmitterId })
      .then((result) => {
        if (!alive.current) return
        onBind(current.role, bindingOfLearned(result, transmitterId))
        setLearned((n) => n + 1)
        advance()
      })
      .catch(
        (err: unknown) =>
          alive.current &&
          setError(err instanceof Error ? err.message : t('remote.sources.learn.failed')),
      )
  }
  return (
    <>
      <DialogHeader className="flex-row items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={learn.isPending}
          onClick={onBack}
          aria-label={t('remote.sequence.back')}
          data-testid="sequence-back"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <div className="min-w-0">
          <DialogTitle className="truncate">{t('remote.sequence.title')}</DialogTitle>
          <p className="truncate text-xs text-foreground-muted">
            {step === undefined
              ? t('remote.sequence.doneCount', { count: learned })
              : t('remote.sequence.progress', {
                  current: index + 1,
                  total: steps.length,
                })}
          </p>
        </div>
      </DialogHeader>
      <DialogBody className="space-y-3" data-testid="learn-sequence">
        {step === undefined ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-foreground-muted">
              {t('remote.sequence.finished', { count: learned })}
            </p>
            <Button onClick={onBack} data-testid="sequence-finish">
              {t('remote.sequence.finish')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">{step.label}</h3>
              <Badge variant="warning">{t('remote.commands.status.missing')}</Badge>
            </div>
            <p className="text-sm text-foreground-muted">
              {info.data?.learn === false
                ? t('remote.sequence.unsupported')
                : t('remote.sequence.hint', { name: step.label })}
            </p>
            {error !== null && (
              <p role="alert" className="text-xs text-danger" data-testid="sequence-error">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={learn.isPending || info.data?.learn === false}
                onClick={() => run(step)}
                data-testid="sequence-learn"
              >
                {learn.isPending ? t('remote.ways.learning') : t('remote.ways.learn')}
              </Button>
              <Button
                variant="ghost"
                disabled={learn.isPending}
                onClick={advance}
                data-testid="sequence-skip"
              >
                {t('remote.sequence.skip')}
              </Button>
            </div>
          </div>
        )}
      </DialogBody>
    </>
  )
}
