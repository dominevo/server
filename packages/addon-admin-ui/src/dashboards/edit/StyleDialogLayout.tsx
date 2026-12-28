/** The choices of a widget and its picture: one over the other on a phone, side by side elsewhere. */
import type { ReactNode } from 'react'

export interface StyleDialogLayoutProps {
  readonly preview: ReactNode
  /** On a phone: the picture first, to stay in sight, or between the choices and the notes. */
  readonly previewFirst?: boolean
  readonly children: ReactNode
  readonly notes?: ReactNode
}

export function StyleDialogLayout(props: StyleDialogLayoutProps): ReactNode {
  const { preview, previewFirst = false, children, notes } = props
  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:grid-rows-[auto_1fr] md:gap-x-6">
      <div className={previewFirst ? 'order-2 min-w-0 md:order-none' : 'min-w-0'}>{children}</div>
      <div
        className={
          previewFirst
            ? 'order-1 min-w-0 md:order-none md:row-span-2'
            : 'min-w-0 md:col-start-2 md:row-span-2 md:row-start-1'
        }
      >
        {preview}
      </div>
      {notes !== undefined && (
        <div className="order-3 min-w-0 text-sm text-foreground-muted md:order-none md:col-start-1">
          {notes}
        </div>
      )}
    </div>
  )
}
