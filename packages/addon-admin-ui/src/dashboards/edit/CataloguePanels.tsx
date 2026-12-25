/** Where the catalogue is: a column beside the page on a wide one, a sheet over it elsewhere. */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@dominevo/ui-library'
import { ArrowLeft } from 'lucide-react'
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewWidgetOffer } from '../grid/GridCanvas'
import { AddonCatalogue } from './AddonCatalogue'
import { Catalogue } from './Catalogue'
import type { Additions } from './use-additions'

interface PanelTitleProps {
  readonly title: string
  /** Given in the list of the addons, to go back to the catalogue. */
  readonly onBack: (() => void) | undefined
}

function PanelTitle({ title, onBack }: PanelTitleProps): ReactNode {
  const { t } = useTranslation()
  const back = useRef<HTMLButtonElement>(null)
  const isBack = onBack !== undefined
  // What was pressed to come here is gone, and the focus with it.
  useEffect(() => {
    if (isBack) back.current?.focus()
  }, [isBack])
  return (
    <span className="flex min-w-0 items-center gap-1">
      {isBack && (
        <Button
          ref={back}
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 shrink-0"
          aria-label={t('common.back')}
          onClick={onBack}
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
      )}
      <span className="min-w-0">{title}</span>
    </span>
  )
}

export interface CataloguePanelProps {
  readonly isAdmin: boolean
  readonly additions: Additions
}

interface PanelContent {
  readonly title: ReactNode
  readonly content: ReactNode
}

type Grabbed = (event: PointerEvent<HTMLElement>, offer: NewWidgetOffer) => void

/** The catalogue, or the list of the addons in its place. */
function usePanel(
  { isAdmin, additions }: CataloguePanelProps,
  heading: string,
  onGrab?: Grabbed,
): PanelContent {
  const { t } = useTranslation()
  const [inAddons, setInAddons] = useState(false)
  if (inAddons) {
    return {
      title: (
        <PanelTitle title={t('dashboards.edit.addons.title')} onBack={() => setInAddons(false)} />
      ),
      content: <AddonCatalogue onPickOffer={additions.pickOffer} onGrab={onGrab} />,
    }
  }
  return {
    title: <PanelTitle title={heading} onBack={undefined} />,
    content: (
      <Catalogue
        isAdmin={isAdmin}
        onPickOffer={additions.pickOffer}
        onPickRoom={additions.askRoom}
        onAddSection={additions.askSection}
        onOpenAddons={() => setInAddons(true)}
        onGrab={onGrab}
      />
    ),
  }
}

export interface CatalogueColumnProps extends CataloguePanelProps {
  readonly onGrab: Grabbed
}

export function CatalogueColumn({ onGrab, ...props }: CatalogueColumnProps): ReactNode {
  const { t } = useTranslation()
  const { title, content } = usePanel(props, t('dashboards.edit.add'), onGrab)
  return (
    <aside
      aria-label={t('dashboards.edit.add')}
      className="w-78 shrink-0 border-l border-border bg-surface"
    >
      <div className="sticky top-14.5 max-h-[calc(100dvh-3.625rem)] overflow-y-auto p-4">
        <h2 className="pb-3 text-base font-bold text-foreground">{title}</h2>
        {content}
      </div>
    </aside>
  )
}

export function CatalogueSheet(props: CataloguePanelProps): ReactNode {
  const { target, cancel } = props.additions
  const { t } = useTranslation()
  const section = target?.title ?? ''
  const heading =
    section === '' ? t('dashboards.edit.add') : t('dashboards.edit.addTo', { section })
  const { title, content } = usePanel(props, heading)
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent width="sm" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>{content}</DialogBody>
      </DialogContent>
    </Dialog>
  )
}
