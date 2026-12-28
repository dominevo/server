/** The dialog of a widget's settings. Its tabs beside the first are the same for every widget. */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@dominevo/ui-library'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleDialogLayout } from './StyleDialogLayout'

export type SettingsTab = 'content' | 'look' | 'rule'

/** As high as a finger needs on a phone. */
const TOUCH = 'min-h-11 min-w-16 md:min-h-0 md:min-w-0'

export interface SettingsDialogProps {
  readonly name: string
  /** A tab without anything to set is not there. */
  readonly tabs: Readonly<Partial<Record<SettingsTab, ReactNode>>>
  /** The tab "Done" shows instead of closing: something in it is to be finished. */
  readonly unfinished: SettingsTab | null
  /** Something it depends on is being read: "Done" waits. */
  readonly waiting?: boolean
  /** The widget as it is being set: it stays in sight under every tab. */
  readonly preview?: ReactNode
  readonly onDone: () => void
  readonly onClose: () => void
}

const ORDER: readonly SettingsTab[] = ['content', 'look', 'rule']

export function SettingsDialog(props: SettingsDialogProps): ReactNode {
  const { name, tabs, unfinished, waiting = false, preview, onDone, onClose } = props
  const { t } = useTranslation()
  const shown = ORDER.filter((id) => tabs[id] !== undefined)
  const [open, setOpen] = useState<string>(shown[0] ?? 'look')
  const form = useId()
  const done = (): void => (unfinished === null ? onDone() : setOpen(unfinished))
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!waiting) done()
  }
  const fields = (id: SettingsTab): ReactNode => {
    const className = 'flex flex-col gap-4 pt-4'
    // The buttons of the condition editor would send a form, so its tab is not in one.
    if (id === 'rule') return <div className={className}>{tabs[id]}</div>
    return (
      <form id={form} onSubmit={submit} className={className}>
        {tabs[id]}
      </form>
    )
  }
  const tabbed = (
    <Tabs value={open} onValueChange={setOpen}>
      <TabsList>
        {shown.map((id) => (
          <TabsTrigger key={id} value={id}>
            {t(`dashboards.edit.settings.tab.${id}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      {shown.map((id) => (
        <TabsContent key={id} value={id}>
          {fields(id)}
        </TabsContent>
      ))}
    </Tabs>
  )
  return (
    <Dialog open onOpenChange={(stays) => !stays && onClose()}>
      <DialogContent
        width={preview === undefined ? 'lg' : 'xl'}
        placement="sheet-on-mobile"
        {...(preview !== undefined && { scroll: 'body' as const })}
      >
        <DialogHeader>
          <DialogTitle>{t('dashboards.edit.settings.title', { name })}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {preview === undefined ? (
            tabbed
          ) : (
            <StyleDialogLayout preview={preview} previewFirst>
              {tabbed}
            </StyleDialogLayout>
          )}
        </DialogBody>
        <DialogFooter>
          <Button className={TOUCH} type="button" variant="ghost" onClick={onClose}>
            {t('dashboards.edit.cancel')}
          </Button>
          {open === 'rule' ? (
            <Button className={TOUCH} type="button" disabled={waiting} onClick={done}>
              {t('dashboards.edit.done')}
            </Button>
          ) : (
            <Button className={TOUCH} type="submit" form={form} disabled={waiting}>
              {t('dashboards.edit.done')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
