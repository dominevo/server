/** What stands in the cell of a widget with a style while there is nothing to say of what it is of. */
import { CircleSlash, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { GridSize } from '../../model/layout'
import { CompactTile } from '../CompactTile'
import { MissingTile } from '../TileCard'
import { IconTile, UNKNOWN_ICON } from '../TileFrame'
import { NotReadLink } from '../TileLink'

export interface MissingFormProps {
  readonly icon?: LucideIcon
  readonly name: string
  readonly size: GridSize
  /** Why. */
  readonly words: string
  /** It can be asked again: the link that does takes the place of the words. */
  readonly onRetry?: (() => void) | undefined
}

export function MissingForm(props: MissingFormProps): ReactNode {
  const { icon = CircleSlash, name, size, words, onRetry } = props
  const link = onRetry && <NotReadLink onPress={onRetry} />
  if (size.w > 1) return <MissingTile icon={icon} name={name} line={link ?? words} />
  return (
    <CompactTile
      look="missing"
      icon={<IconTile icon={icon} className={UNKNOWN_ICON} />}
      name={name}
      value={words}
      line="value"
    >
      {link}
    </CompactTile>
  )
}
