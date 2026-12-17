import { useState } from 'react'
import {
  Button,
  ConfigColorFieldControl,
  ConfigImageFieldControl,
  ConfigImageFieldView,
  ConfirmDialogProvider,
  ImageCropDialog,
  LookPresetPicker,
} from '@dominevo/ui-library'
import type { ConfigImageField, GroupLookPreset } from '@dominevo/types'
import { listEntry, type GalleryEntry } from './gallery-model'

// i18n-ignore-start: sample content shown by the gallery, never operator copy
// ui-check-ok: sample colour data
const SET_COLOUR = '#17A2B8'
// ui-check-ok: sample colour data
const SWATCHES = ['#3B82F6', '#17A2B8', '#22C55E'] as const
// ui-check-ok: sample colour data
const COLOUR_A = '#F97316'
// ui-check-ok: sample colour data
const COLOUR_B = '#8B5CF6'
const PRESETS: readonly GroupLookPreset[] = [
  { id: 'a', name: 'Service A', color: COLOUR_A, family: 'service' },
  { id: 'b', name: 'Service B', color: COLOUR_B, family: 'service' },
]
const IMAGE_FIELD: ConfigImageField = { type: 'image', key: 'image', label: 'Image', cap: 'sample' }
const SAMPLE_PICTURE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='100'%3E%3Crect width='160' height='100' fill='gray'/%3E%3C/svg%3E"
// i18n-ignore-end

function CropDialogSample() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Adjust crop
      </Button>
      {open && (
        <ImageCropDialog
          src={SAMPLE_PICTURE}
          aspect={1}
          onApply={async () => null}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

export const LOOK_ENTRIES: readonly GalleryEntry[] = [
  listEntry('ConfigColorFieldControl', [
    [
      'Value=unset',
      () => (
        <ConfigColorFieldControl value={undefined} swatches={SWATCHES} onChange={() => undefined} />
      ),
    ],
    [
      'Value=set',
      () => (
        <ConfigColorFieldControl
          value={SET_COLOUR}
          swatches={SWATCHES}
          onChange={() => undefined}
        />
      ),
    ], // ui-check-ok: sample data
  ]),
  listEntry(
    'ConfigImageFieldView',
    [
      [
        'State=save-first',
        () => (
          <ConfirmDialogProvider>
            <ConfigImageFieldView
              field={IMAGE_FIELD}
              value={null}
              port={null}
              presets={[]}
              fill={() => undefined}
            />
          </ConfirmDialogProvider>
        ),
      ],
    ],
    { limit: 'Only the save-first state is drawn; the other states write through a capability.' },
  ),
  listEntry(
    'ConfigImageFieldControl',
    [
      [
        'Cap=unsupported',
        () => <ConfigImageFieldControl field={IMAGE_FIELD} value={null} fill={() => undefined} />,
      ],
    ],
    { limit: 'Only the unregistered-capability state is drawn; a registered one needs a hub.' },
  ),
  listEntry('LookPresetPicker', [
    ['Presets=2', () => <LookPresetPicker presets={PRESETS} onPick={() => undefined} />],
  ]),
  listEntry('ImageCropDialog', [['Open=trigger', () => <CropDialogSample />]], {
    limit: 'Only the trigger is drawn; the dialog opens on press.',
  }),
]
