/** What is edited, for which size, and how it ends. */
import type { DashboardBreakpoint } from '@dominevo/types/client'
import { Button, cn, ViewSwitch, type ViewSwitchOption } from '@dominevo/ui-library'
import { Loader2, Monitor, Plus, Smartphone, Tablet } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface EditorHeaderProps {
  readonly title: string
  readonly narrow: boolean
  readonly breakpoint: DashboardBreakpoint
  readonly onBreakpoint: (breakpoint: DashboardBreakpoint) => void
  readonly saving: boolean
  readonly dirty: boolean
  readonly onRename: () => void
  readonly onAddSection: () => void
  readonly onCancel: () => void
  readonly onSave: () => void
}

function SizeSwitch(
  props: Pick<EditorHeaderProps, 'breakpoint' | 'onBreakpoint' | 'narrow'>,
): ReactNode {
  const { t } = useTranslation()
  const options: readonly ViewSwitchOption<DashboardBreakpoint>[] = [
    { id: 'phone', label: t('dashboards.edit.size.phone'), icon: Smartphone },
    { id: 'tablet', label: t('dashboards.edit.size.tablet'), icon: Tablet },
    { id: 'desktop', label: t('dashboards.edit.size.desktop'), icon: Monitor },
  ]
  return (
    <ViewSwitch
      options={options}
      value={props.breakpoint}
      onChange={props.onBreakpoint}
      ariaLabel={t('dashboards.edit.size.label')}
      iconsOnly={props.narrow}
      size={props.narrow ? 'touch' : 'compact'}
    />
  )
}

export function EditorHeader(props: EditorHeaderProps): ReactNode {
  const { title, narrow, breakpoint, saving, dirty, onRename, onAddSection, onCancel, onSave } =
    props
  const { t } = useTranslation()
  const cancel = (
    <Button type="button" variant="secondary" size="md" onClick={onCancel}>
      {t('dashboards.edit.cancel')}
    </Button>
  )
  const save = (
    <Button type="button" size="md" disabled={saving || !dirty} onClick={onSave}>
      {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {t('dashboards.edit.save')}
    </Button>
  )
  const name = (
    <Button
      type="button"
      variant="unstyled"
      title={t('dashboards.edit.nameAndIcon')}
      onClick={onRename}
      className="min-w-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
    >
      <h1 className="truncate text-base font-bold text-foreground">
        {narrow ? t('dashboards.edit.title') : t('dashboards.edit.titleOf', { title })}
      </h1>
    </Button>
  )
  return (
    <header
      className={cn(
        'sticky top-0 z-40 grid h-14.5 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-border bg-background',
        narrow ? 'px-3.5' : 'px-5',
      )}
    >
      <div className="flex min-w-0 justify-start">{narrow ? cancel : name}</div>
      {/* A phone edits its own size; another one, squeezed in here, must say what it is. */}
      {narrow && breakpoint === 'phone' ? name : <SizeSwitch {...props} />}
      <div className="flex justify-end gap-2">
        {!narrow && (
          <>
            <Button type="button" variant="secondary" size="md" onClick={onAddSection}>
              <Plus className="size-4" aria-hidden />
              {t('dashboards.edit.section')}
            </Button>
            {cancel}
          </>
        )}
        {save}
      </div>
    </header>
  )
}
