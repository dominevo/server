/**
 * The camera filter of the Frames tab: a button that says what the filter is
 * ("Any camera" / "2 cameras") and opens the library's {@link ScopeList} in a
 * dialog (D1138) — search, the list scrolling inside its box, the picked cameras
 * always in view with a remove control. An empty pick means every camera. The
 * filter is the URL, not a saved setting: a pick applies at once.
 */
import {
  type AddManyItem,
  Button,
  type DeviceListState,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ScopeList,
} from '@dominevo/ui-library'
import { Camera } from 'lucide-react'
import { useState, type JSX } from 'react'
import { useT } from '../../i18n/index.js'

export interface CorpusCameraFilterProps {
  readonly cameras: readonly AddManyItem<number>[]
  readonly listState: DeviceListState
  readonly value: readonly number[]
  readonly onChange: (next: readonly number[]) => void
}

export function CorpusCameraFilter({
  cameras,
  listState,
  value,
  onChange,
}: CorpusCameraFilterProps): JSX.Element {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="corpus-camera-filter"
        aria-label={t('corpus.filter.cameras')}
        onClick={() => setOpen(true)}
      >
        <Camera className="h-3 w-3" aria-hidden="true" />
        <span className="ml-1">
          {value.length === 0
            ? t('corpus.filter.anyCamera')
            : t('corpus.filter.camerasPicked', { count: value.length })}
        </span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          width="xl"
          placement="sheet-on-mobile"
          scroll="body"
          aria-label={t('corpus.filter.cameras')}
        >
          <DialogHeader>
            <DialogTitle>{t('corpus.filter.cameras')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="p-2 sm:p-4">
            {open && (
              <ScopeList<number>
                items={cameras}
                listState={listState}
                noun="camera"
                value={value}
                onChange={(next) => onChange(next)}
                emptyMeansAll
                emptyLabel={t('corpus.filter.anyCamera')}
                testId="corpus-camera-list"
              />
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setOpen(false)}>
              {t('corpus.filter.camerasDone')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
