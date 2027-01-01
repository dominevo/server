/** The name and the icon of a dashboard, a page or a section. */
import type { IconKey } from '@dominevo/types'
import {
  DASHBOARD_BACKGROUNDS,
  DASHBOARD_BOUNDS,
  type DashboardBackground,
} from '@dominevo/types/client'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  cn,
  IconPicker,
  Input,
  ViewSwitch,
} from '@dominevo/ui-library'
import { Ban, Image } from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PAGE_TINTS } from '../view/PageBackground'

export interface NamedLabel {
  readonly title: string
  readonly icon: string | null
  /** Of a page: `null` is none. Absent for what has no background. */
  readonly background?: DashboardBackground | null
}

export interface NameDialogProps {
  readonly heading: string
  readonly start: NamedLabel
  /** A section may go without a name. */
  readonly nameNeeded: boolean
  readonly doneLabel: string
  readonly onDone: (label: NamedLabel) => void
  readonly onClose: () => void
}

/** The colours of a background, small: the same ones the page is drawn with. */
const swatchOf = (preset: DashboardBackground | null): string =>
  preset === null ? 'bg-background' : cn('bg-linear-to-b', PAGE_TINTS[preset])

export function NameDialog(props: NameDialogProps): ReactNode {
  const { heading, start, nameNeeded, doneLabel, onDone, onClose } = props
  const { t } = useTranslation()
  const inputId = useId()
  const [title, setTitle] = useState(start.title)
  const [icon, setIcon] = useState(start.icon)
  const [background, setBackground] = useState(start.background)
  const missing = nameNeeded && title.trim() === ''
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!missing) {
      onDone({ title: title.trim(), icon, ...(background !== undefined && { background }) })
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{heading}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex items-end gap-3">
              <div className="min-w-0 flex-1">
                <FormField label={t('dashboards.new.name')}>
                  <Input
                    id={inputId}
                    aria-label={t('dashboards.new.name')}
                    autoFocus
                    value={title}
                    maxLength={DASHBOARD_BOUNDS.titleLength}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </FormField>
              </div>
              <IconPicker
                value={icon}
                onPick={(key: IconKey | null) => setIcon(key)}
                fallbackGlyph={Image}
                clearGlyph={Ban}
                labels={{
                  trigger: t('dashboards.edit.icon.change'),
                  panel: t('dashboards.edit.icon.title'),
                  searchPlaceholder: t('dashboards.edit.icon.search'),
                  clear: t('dashboards.edit.icon.none'),
                  noMatches: t('dashboards.edit.icon.noMatches'),
                }}
              />
            </div>
            {background !== undefined && (
              <div className="mt-4">
                <FormField label={t('dashboards.edit.background.label')}>
                  <ViewSwitch
                    ariaLabel={t('dashboards.edit.background.label')}
                    appearance="swatches"
                    options={(['none', ...DASHBOARD_BACKGROUNDS] as const).map((id) => ({
                      id,
                      label: t(`dashboards.edit.background.${id}`),
                      swatchClassName: swatchOf(id === 'none' ? null : id),
                    }))}
                    value={background ?? 'none'}
                    onChange={(id) => setBackground(id === 'none' ? null : id)}
                  />
                </FormField>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('dashboards.edit.cancel')}
            </Button>
            <Button type="submit" disabled={missing}>
              {doneLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
