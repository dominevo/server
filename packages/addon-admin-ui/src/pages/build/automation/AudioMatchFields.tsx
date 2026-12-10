/**
 * What an audio source matches: the labels a camera may hear (with the score
 * they must reach) and, or instead, a loud noise at or over a level. Shared by
 * the automation row and the device's "Triggered by" dialog, so both ask the
 * same question the same way. It edits the caller's draft and writes nothing.
 */
import {
  AUDIO_TRIGGER_LOUD_DBFS_MAX,
  AUDIO_TRIGGER_LOUD_DBFS_MIN,
  eventKindLabel,
} from '@dominevo/types'
import { formatNumeric, Slider, Switch, ToggleChipRow } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { vocabLocale } from '../flow/command-vocab'
import { FieldLabel } from '../flow/scene-pickers'
import {
  AUDIO_LABEL_IDS,
  type AudioMatch,
  audioMatchProblem,
  withAudioLabels,
  withAudioLoud,
  withAudioLoudDbfs,
  withAudioMinScore,
} from './audio-match-model'

const PERCENT = 100

export interface AudioMatchFieldsProps {
  readonly match: AudioMatch
  readonly disabled?: boolean
  readonly onChange: (next: AudioMatch) => void
}

export function AudioMatchFields({ match, disabled, onChange }: AudioMatchFieldsProps): ReactNode {
  const { t, i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  // A stored label the catalog no longer offers stays on screen, so it can be switched off.
  const ids = [...AUDIO_LABEL_IDS, ...match.labels.filter((id) => !AUDIO_LABEL_IDS.includes(id))]
  const percent = Math.round((match.minScore ?? 0) * PERCENT)
  const loud = match.loudDbfs !== null
  const problem = audioMatchProblem(match)
  return (
    <fieldset disabled={disabled} className="w-full min-w-0 space-y-3" data-testid="audio-match">
      <div className="space-y-1">
        <FieldLabel>{t('flow.audio.labels')}</FieldLabel>
        <ToggleChipRow
          chips={ids.map((id) => ({ id, label: eventKindLabel(`audio-${id}`, locale) }))}
          off={new Set(ids.filter((id) => !match.labels.includes(id)))}
          wrap
          ariaLabel={t('flow.audio.labels')}
          testId="audio-labels"
          onChange={(off) =>
            onChange(
              withAudioLabels(
                match,
                ids.filter((id) => !off.has(id)),
              ),
            )
          }
        />
      </div>
      {match.labels.length > 0 && (
        <div className="space-y-1">
          <FieldLabel>
            {percent === 0
              ? t('flow.scene.minScoreAny', 'Any score')
              : t('flow.scene.minScore', 'At least {{value}} score', {
                  value: formatNumeric(percent / PERCENT, undefined),
                })}
          </FieldLabel>
          <Slider
            min={0}
            max={PERCENT}
            value={percent}
            aria-label={t('flow.scene.minScoreAria', 'Minimum score')}
            className="block w-full max-w-sm accent-primary"
            data-testid="audio-min-score"
            onChange={(e) => onChange(withAudioMinScore(match, Number(e.target.value) / PERCENT))}
          />
        </div>
      )}
      <label className="flex items-center gap-2 text-xs text-foreground-muted">
        <Switch
          aria-label={t('flow.audio.loud')}
          checked={loud}
          data-testid="audio-loud"
          onCheckedChange={(next) => onChange(withAudioLoud(match, next))}
        />
        {match.labels.length > 0 ? t('flow.audio.loudAlso') : t('flow.audio.loud')}
      </label>
      {match.loudDbfs !== null && (
        <div className="space-y-1">
          <FieldLabel>{t('flow.audio.loudAt', { value: match.loudDbfs })}</FieldLabel>
          <Slider
            min={AUDIO_TRIGGER_LOUD_DBFS_MIN}
            max={AUDIO_TRIGGER_LOUD_DBFS_MAX}
            step={1}
            value={match.loudDbfs}
            aria-label={t('flow.audio.loudAria')}
            className="block w-full max-w-sm accent-primary"
            data-testid="audio-loud-dbfs"
            onChange={(e) => onChange(withAudioLoudDbfs(match, Number(e.target.value)))}
          />
          <p className="text-xs text-foreground-subtle">{t('flow.audio.loudHint')}</p>
        </div>
      )}
      {problem === 'empty' && (
        <p role="alert" className="text-xs text-danger" data-testid="audio-match-empty">
          {t('flow.audio.empty')}
        </p>
      )}
    </fieldset>
  )
}
