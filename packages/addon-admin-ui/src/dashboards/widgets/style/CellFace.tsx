/** What a cell that is a button shows: an icon and a line under it, or what did not run. */
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export interface CellFaceProps {
  readonly icon: LucideIcon
  readonly words: string
  readonly problem: string | null
}

export const CellFace = ({ icon: Icon, words, problem }: CellFaceProps): ReactNode => (
  <>
    <Icon className="size-6.5 shrink-0" aria-hidden />
    <span
      role={problem === null ? undefined : 'status'}
      className="line-clamp-2 max-w-full break-words text-center text-label font-semibold leading-4"
    >
      {problem ?? words}
    </span>
  </>
)
