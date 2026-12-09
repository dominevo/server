/**
 * The shell for a choice made in two or three parts (a device, then a value;
 * a device, then a command): numbered columns that read left to right, each
 * scrolling on its own. On a narrow container or a phone the columns become
 * steps, 1 then 2 then 3, with Back (D1138).
 */
import { type ReactNode, useRef, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { type ShellLayout, useContainerLayout } from '../selection-shell/use-container-layout'

export interface ColumnsShellColumn {
  readonly id: string
  readonly title: string
  readonly content: ReactNode
  /**
   * `column` (default): the shell scrolls the column. `self`: the content is
   * a flex child that owns its scroll (a searchable list with its own header).
   */
  readonly scroll?: 'column' | 'self'
}

export interface ColumnsShellProps {
  /** Two or three columns. */
  readonly columns: readonly ColumnsShellColumn[]
  /** Whether a step may be left forward (steps layout). Absent = always. */
  readonly canAdvance?: (columnIndex: number) => boolean
  /** Always visible above the columns, in every layout: what is picked, with its remove button. */
  readonly summary?: ReactNode
  /** The step a narrow layout opens on (a choice already made opens on its last step). Default 0. */
  readonly initialStep?: number
  readonly layout?: ShellLayout
  readonly fill?: boolean
  readonly testId?: string
}

export function ColumnsShell({
  columns,
  canAdvance,
  summary,
  initialStep = 0,
  layout: forcedLayout,
  fill = false,
  testId,
}: ColumnsShellProps): ReactNode {
  const t = useUiText()
  const rootRef = useRef<HTMLDivElement>(null)
  const layout = useContainerLayout(rootRef, forcedLayout)
  const [step, setStep] = useState(initialStep)
  const last = columns.length - 1
  const at = Math.min(step, last)
  const frame = cn(
    'flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface',
    fill ? 'h-full' : 'h-full max-h-[min(70vh,34rem)]',
  )

  if (layout === 'wide') {
    return (
      <div
        ref={rootRef}
        data-testid={testId ?? 'columns-shell'}
        data-layout={layout}
        className={frame}
      >
        {summary}
        <div
          className={cn(
            'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] divide-x divide-border-subtle',
            columns.length === 3 ? 'grid-cols-3' : 'grid-cols-2',
          )}
        >
          {columns.map((column, index) => (
            <section key={column.id} aria-label={column.title} className="flex min-h-0 flex-col">
              <h3 className="px-3 py-2 text-sm font-semibold text-foreground">
                {index + 1} · {column.title}
              </h3>
              <div
                data-testid={`columns-shell-${column.id}`}
                className={
                  column.scroll === 'self'
                    ? 'flex min-h-0 flex-1 flex-col'
                    : 'min-h-0 flex-1 overflow-y-auto px-2 pb-2'
                }
              >
                {column.content}
              </div>
            </section>
          ))}
        </div>
      </div>
    )
  }

  const current = columns[at]
  return (
    <div
      ref={rootRef}
      data-testid={testId ?? 'columns-shell'}
      data-layout={layout}
      className={frame}
    >
      {summary}
      <h3 className="border-b border-border-subtle px-3 py-2 text-sm font-semibold text-foreground">
        {t('uiLibrary.columnsShell.step', 'Step {{current}} of {{total}}', {
          current: at + 1,
          total: columns.length,
        })}{' '}
        · {current?.title}
      </h3>
      <div
        data-testid="columns-shell-step"
        className={
          current?.scroll === 'self'
            ? 'flex min-h-0 flex-1 flex-col'
            : 'min-h-0 flex-1 overflow-y-auto px-2 py-2'
        }
      >
        {current?.content}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle p-2">
        <Button variant="outline" disabled={at === 0} onClick={() => setStep(at - 1)}>
          {t('uiLibrary.columnsShell.back', 'Back')}
        </Button>
        <Button
          disabled={at === last || canAdvance?.(at) === false}
          onClick={() => setStep(at + 1)}
        >
          {t('uiLibrary.columnsShell.next', 'Next')}
        </Button>
      </div>
    </div>
  )
}
