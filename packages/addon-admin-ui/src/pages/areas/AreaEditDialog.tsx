/**
 * Create or edit ONE area in a dialog: name, parent, icon, description. The
 * fields are a local draft; nothing is written until Save, and Cancel drops it.
 */
import { type Area, type IconKey, LOCATION_DESCRIPTION_MAX } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  Input,
  Label,
  TEXT_HINT,
  Textarea,
} from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AreaIconPicker } from './AreaIconPicker'
import { AreaParentPicker } from './AreaParentPicker'

export interface AreaDraft {
  readonly name: string
  readonly parentId: string | null
  readonly icon: IconKey | null
  readonly description: string
}

export interface AreaEditDialogProps {
  readonly areas: readonly Area[]
  /** The area being edited, `null` to create. */
  readonly area: Area | null
  /** The parent a new area starts under. */
  readonly initialParentId: string | null
  /** Save the draft; a refusal throws and is shown inside the dialog. */
  readonly onSave: (draft: AreaDraft) => Promise<void>
  readonly onClose: () => void
}

export function AreaEditDialog({
  areas,
  area,
  initialParentId,
  onSave,
  onClose,
}: AreaEditDialogProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<AreaDraft>({
    name: area?.name ?? '',
    parentId: area === null ? initialParentId : area.parentId,
    icon: area?.icon ?? null,
    description: area?.description ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const name = draft.name.trim()

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await onSave({ ...draft, name })
      onClose()
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message.length > 0
          ? err.message
          : t('areas.edit.failed', 'Could not save the area.'),
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="md" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>
            {area === null
              ? t('areas.edit.createTitle', 'New area')
              : t('areas.edit.editTitle', 'Edit area')}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            <div>
              <Label htmlFor="area-name">{t('areas.edit.name', 'Name')}</Label>
              <Input
                id="area-name"
                value={draft.name}
                autoFocus
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <p className={`mt-1 ${TEXT_HINT}`}>
                {t('areas.edit.nameHint', 'A name is used once across all areas.')}
              </p>
            </div>
            <div>
              <Label>{t('areas.parent.label', 'Inside')}</Label>
              <AreaParentPicker
                areas={areas}
                areaId={area?.id ?? null}
                value={draft.parentId}
                onChange={(parentId) => setDraft({ ...draft, parentId })}
              />
            </div>
            <div className="flex items-center gap-2">
              <Label>{t('areas.edit.icon', 'Icon')}</Label>
              <AreaIconPicker
                name={name.length > 0 ? name : t('areas.edit.newArea', 'the new area')}
                icon={draft.icon}
                busy={saving}
                onPick={(icon) => setDraft({ ...draft, icon })}
              />
            </div>
            <div>
              <Label htmlFor="area-description">
                {t('areas.edit.description', 'What is there')}
              </Label>
              <Textarea
                id="area-description"
                rows={3}
                maxLength={LOCATION_DESCRIPTION_MAX}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
              <p className={`mt-1 ${TEXT_HINT}`}>
                {t(
                  'areas.edit.descriptionHint',
                  'Given to the AI with the pictures. Describe the place, not what happens in it.',
                )}
              </p>
            </div>
            {error !== null && <ErrorBox message={error} />}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={saving || name.length === 0}>
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
