/**
 * The other ways to give a key a code: search the IR library, learn it from the
 * original remote, or bind another device's command instead of a code. Learn
 * shows only when the default transmitter says it can learn (`getInfo.learn`).
 */
import { Button, useIrTransmitterGetInfo, useIrTransmitterLearn } from '@dominevo/ui-library'
import type { RemoteBinding } from '@dominevo/types'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bindingOfLearned } from './ir-library-model'

export interface CodeWaysProps {
  /** The remote's default transmitter; null until one is picked. */
  readonly transmitterId: number | null
  /** Absent: the key has no library to search (a source). */
  readonly onLibrary?: () => void
  readonly onOther: () => void
  readonly onLearned: (binding: RemoteBinding) => void
}

const CARD =
  'h-auto min-h-16 flex-col items-start justify-start gap-1 whitespace-normal p-3 text-left'

function Way({
  title,
  hint,
  disabled,
  onClick,
  testId,
}: {
  readonly title: string
  readonly hint: string
  readonly disabled?: boolean
  readonly onClick: () => void
  readonly testId: string
}): ReactNode {
  return (
    <Button
      variant="outline"
      className={CARD}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-caption font-normal text-foreground-muted">{hint}</span>
    </Button>
  )
}

export function CodeWays({
  transmitterId,
  onLibrary,
  onOther,
  onLearned,
}: CodeWaysProps): ReactNode {
  const { t } = useTranslation()
  const info = useIrTransmitterGetInfo(
    { deviceId: transmitterId ?? 0 },
    { enabled: transmitterId !== null },
  )
  const learn = useIrTransmitterLearn()
  const [error, setError] = useState<string | null>(null)
  const runLearn = (): void => {
    if (transmitterId === null) return
    setError(null)
    learn
      .mutateAsync({ deviceId: transmitterId })
      .then((result) => onLearned(bindingOfLearned(result, transmitterId)))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : t('remote.sources.learn.failed')),
      )
  }
  return (
    <div className="space-y-2" data-testid="code-ways">
      <p className="text-xs text-foreground-muted">{t('remote.panel.otherWays')}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {onLibrary !== undefined && (
          <Way
            title={t('remote.ways.library')}
            hint={t('remote.ways.libraryHint')}
            disabled={transmitterId === null}
            onClick={onLibrary}
            testId="way-library"
          />
        )}
        {info.data?.learn === true && (
          <Way
            title={learn.isPending ? t('remote.ways.learning') : t('remote.ways.learn')}
            hint={t('remote.ways.learnHint')}
            disabled={learn.isPending}
            onClick={runLearn}
            testId="way-learn"
          />
        )}
        <Way
          title={t('remote.ways.other')}
          hint={t('remote.ways.otherHint')}
          onClick={onOther}
          testId="way-other"
        />
      </div>
      {transmitterId === null && (
        <p className="text-xs text-foreground-muted">{t('remote.library.noTransmitter')}</p>
      )}
      {error !== null && (
        <p role="alert" className="text-xs text-danger" data-testid="way-learn-error">
          {error}
        </p>
      )}
    </div>
  )
}
