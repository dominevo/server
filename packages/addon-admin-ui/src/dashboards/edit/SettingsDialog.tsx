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
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type SettingsTab = 'content' | 'look'

export interface SettingsDialogProps {
  readonly name: string
  /** A tab without anything to set is not there. */
  readonly tabs: Readonly<Partial<Record<SettingsTab, ReactNode>>>
  readonly onDone: () => void
  readonly onClose: () => void
}

const ORDER: readonly SettingsTab[] = ['content', 'look']

export function SettingsDialog({ name, tabs, onDone, onClose }: SettingsDialogProps): ReactNode {
  const { t } = useTranslation()
  const shown = ORDER.filter((id) => tabs[id] !== undefined)
  const [open, setOpen] = useState<string>(shown[0] ?? 'look')
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    onDone()
  }
  return (
    <Dialog open onOpenChange={(stays) => !stays && onClose()}>
      <DialogContent width="lg" placement="sheet-on-mobile">
        <form onSubmit={submit}>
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
                  <div className="flex flex-col gap-4 pt-4">{tabs[id]}</div>
                </TabsContent>
              ))}
            </Tabs>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('dashboards.edit.cancel')}
            </Button>
            <Button type="submit">{t('dashboards.edit.done')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
