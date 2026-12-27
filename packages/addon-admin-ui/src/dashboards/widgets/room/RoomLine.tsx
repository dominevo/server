/** The line under the name: how the room is, or why the last command did not run. Read whole. */
import type { ReactNode } from 'react'

export interface RoomLineProps {
  readonly problem: string | null
  readonly text: string
}

export function RoomLine({ problem, text }: RoomLineProps): ReactNode {
  if (problem === null) return <span className="line-clamp-2 whitespace-normal">{text}</span>
  return (
    <span role="status" className="line-clamp-2 whitespace-normal text-danger">
      {problem}
    </span>
  )
}
