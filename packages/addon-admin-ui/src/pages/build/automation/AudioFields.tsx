/**
 * The audio row of the `when` tree: "<camera> hears <labels>, or a loud noise".
 *
 * A new row holds NO camera: the stored leaf must name one, so the row says what
 * is missing instead of carrying an id nobody picked. Only cameras whose audio
 * analysis is active are offered (the search answers by binding); a camera
 * already stored stays shown whatever the search says.
 */
import type { AudioLeaf } from '@dominevo/types'
import { DeviceValuePicker } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CAMERA_TYPES } from '../flow/build-device-filters'
import { FieldLabel } from '../flow/scene-pickers'
import { AudioMatchFields } from './AudioMatchFields'
import {
  AUDIO_ANALYSIS_CAP,
  type AudioMatch,
  audioMatchOf,
  audioMatchStored,
} from './audio-match-model'

const HEARS = { caps: [AUDIO_ANALYSIS_CAP] } as const

export interface AudioFieldsProps {
  readonly leaf: AudioLeaf
  readonly onChange: (next: AudioLeaf) => void
}

export function AudioFields({ leaf, onChange }: AudioFieldsProps): ReactNode {
  const { t } = useTranslation()
  const setMatch = (match: AudioMatch): void => {
    const { labels: _labels, minScore: _minScore, loudDbfs: _loudDbfs, ...rest } = leaf
    const stored = audioMatchStored(match)
    onChange({
      ...rest,
      ...(stored.labels === undefined ? {} : { labels: [...stored.labels] }),
      ...(stored.minScore === undefined ? {} : { minScore: stored.minScore }),
      ...(stored.loudDbfs === undefined ? {} : { loudDbfs: stored.loudDbfs }),
    })
  }
  return (
    <div className="w-full min-w-0 space-y-3" data-testid="audio-fields">
      <div className="space-y-1">
        <FieldLabel>{t('flow.audio.camera')}</FieldLabel>
        <DeviceValuePicker
          pick="device"
          noun="camera"
          requires={HEARS}
          fixedTypes={CAMERA_TYPES}
          recentKey="build-audio-cameras"
          clearable={false}
          value={leaf.deviceId === undefined ? null : { deviceId: leaf.deviceId }}
          testId="audio-camera"
          onChange={(picked) => {
            if (picked !== null && picked.deviceId !== leaf.deviceId) {
              onChange({ ...leaf, deviceId: picked.deviceId })
            }
          }}
        />
        {leaf.deviceId === undefined ? (
          <p role="alert" className="text-xs text-danger" data-testid="audio-camera-missing">
            {t('flow.audio.cameraMissing')}
          </p>
        ) : (
          <p className="text-xs text-foreground-subtle">{t('flow.audio.cameraHint')}</p>
        )}
      </div>
      <AudioMatchFields match={audioMatchOf(leaf)} onChange={setMatch} />
    </div>
  )
}
