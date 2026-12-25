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

export type SettingsTab = 'content' | 'look' | 'rule'

export interface SettingsDialogProps {
  readonly name: string
  /** A tab without anything to set is not there. */
  readonly tabs: Readonly<Partial<Record<SettingsTab, ReactNode>>>
  /** The tab "Done" shows instead of closing: something in it is to be finished. */
  readonly unfinished: SettingsTab | null
  readonly onDone: () => void
  readonly onClose: () => void
}

const ORDER: readonly SettingsTab[] = ['content', 'look', 'rule']

export function SettingsDialog(props: SettingsDialogProps): ReactNode {
  const { name, tabs, unfinished, onDone, onClose } = props
  const { t } = useTranslation()
  const shown = ORDER.filter((id) => tabs[id] !== undefined)
  const [open, setOpen] = useState<string>(shown[0] ?? 'look')
  const form = useId()
  const done = (): void => (unfinished === null ? onDone() : setOpen(unfinished))
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    done()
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
  return (
    <Dialog open onOpenChange={(stays) => !stays && onClose()}>
      <DialogContent width="lg" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{t('dashboards.edit.settings.title', { name })}</DialogTitle>
        </DialogHeader>
        <DialogBody>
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
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('dashboards.edit.cancel')}
          </Button>
          {open === 'rule' ? (
            <Button type="button" onClick={done}>
              {t('dashboards.edit.done')}
            </Button>
          ) : (
            <Button type="submit" form={form}>
              {t('dashboards.edit.done')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
