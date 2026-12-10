/**
 * TagStyleDialog — choose the colour and icon of one tag (D1054). Opened from
 * the tag input's suggestions and chips and from the filter menu; there is no
 * tags page. The colour is one of the tag-colour tokens, the icon a catalog
 * key; Save writes both in one `tags.setStyle` call.
 */
import {
  DEFAULT_TAG_ICON,
  type IconKey,
  TAG_COLOR_IDS,
  type TagColorId,
  type TagEntry,
} from '@dominevo/types'
import { Tag as TagGlyph } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import { ErrorBox } from '../error-box'
import { ViewSwitch } from '../view-switch'
import { IconPicker } from '../icon-picker'
import { TAG_SWATCH_CLASS, TagChip } from './tag-chip'
import { tagStyleFor } from './tag-model'

export interface TagStyleDialogProps {
  /** The tag being styled; `null` keeps the dialog closed. */
  readonly name: string | null
  readonly entries: readonly TagEntry[] | undefined
  readonly onClose: () => void
  readonly onSave: (name: string, color: TagColorId, icon: IconKey) => Promise<void>
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function TagStyleDialog({
  name,
  entries,
  onClose,
  onSave,
}: TagStyleDialogProps): JSX.Element | null {
  const uiText = useUiText()
  const initial = name === null ? null : tagStyleFor(name, entries)
  const [color, setColor] = useState<TagColorId>(initial?.color ?? 'tag-a')
  const [icon, setIcon] = useState<IconKey>(initial?.icon ?? DEFAULT_TAG_ICON)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Re-seed whenever a different tag opens the dialog.
  useEffect(() => {
    if (name === null) return
    const seed = tagStyleFor(name, entries)
    setColor(seed.color)
    setIcon(seed.icon)
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new tag re-seeds; a registry refresh must not reset a choice in progress
  }, [name])

  const save = async (): Promise<void> => {
    if (name === null) return
    setSaving(true)
    setError(null)
    try {
      await onSave(name, color, icon)
      onClose()
    } catch (e: unknown) {
      setError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  // Closed = not mounted: a closed native <dialog> still sits in the page, and
  // every tag input would otherwise add a hidden Save / Cancel pair to its form.
  if (name === null) return null

  return (
    <Dialog
      open={name !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent width="sm" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{uiText('uiLibrary.tags.styleTitle', 'Tag style')}</DialogTitle>
        </DialogHeader>
        {name !== null && (
          <DialogBody className="space-y-4">
            <div className="flex items-center gap-2">
              <span className="text-xs text-foreground-subtle">
                {uiText('uiLibrary.tags.preview', 'Preview')}
              </span>
              <TagChip name={name} look={{ name, color, icon, styled: true }} />
            </div>
            <div className="space-y-1.5">
              <span className="text-xs font-medium">
                {uiText('uiLibrary.tags.colour', 'Colour')}
              </span>
              <ViewSwitch
                ariaLabel={uiText('uiLibrary.tags.colour', 'Colour')}
                appearance="swatches"
                value={color}
                onChange={setColor}
                options={TAG_COLOR_IDS.map((id, index) => ({
                  id,
                  label: uiText('uiLibrary.tags.colourN', 'Colour {{n}}', { n: index + 1 }),
                  swatchClassName: TAG_SWATCH_CLASS[id],
                }))}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">{uiText('uiLibrary.tags.icon', 'Icon')}</span>
              <IconPicker
                value={icon}
                onPick={(key) => setIcon(key ?? DEFAULT_TAG_ICON)}
                fallbackGlyph={TagGlyph}
                labels={{
                  trigger: uiText('uiLibrary.tags.iconTrigger', 'Change the icon of {{name}}', {
                    name,
                  }),
                  panel: uiText('uiLibrary.tags.iconPanel', 'Icon for {{name}}', { name }),
                  searchPlaceholder: uiText('uiLibrary.tags.iconSearch', 'Search icons'),
                  clear: uiText('uiLibrary.tags.iconDefault', 'Default icon'),
                  noMatches: uiText('uiLibrary.tags.iconNoMatches', 'No icon matches that'),
                }}
                disabled={saving}
              />
            </div>
            {error !== null && <ErrorBox message={error} />}
          </DialogBody>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {uiText('uiLibrary.tags.cancel', 'Cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={saving || name === null}>
            {uiText('uiLibrary.tags.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
