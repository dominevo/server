/** A link inside the line of a tile, and the one that reads again what was not read. */
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'

export interface TileLinkProps {
  readonly onPress: () => void
  /** What stands in its place in the editor, where a widget is a picture of itself. */
  readonly inPicture: ReactNode
  readonly children: ReactNode
}

/** The widgets are drawn in the editor: nothing in them can be pressed. */
export const PictureOnly = createContext(false)

export function TileLink({ onPress, inPicture, children }: TileLinkProps): ReactNode {
  if (useContext(PictureOnly)) return inPicture
  return (
    // ui-check-ok: a text link inside the line of a tile
    <button type="button" className="cursor-pointer text-left underline" onClick={onPress}>
      {children}
    </button>
  )
}

/** Of anything that was not read. */
export function NotReadLink({ onPress }: Pick<TileLinkProps, 'onPress'>): ReactNode {
  const { t } = useTranslation()
  return (
    <TileLink onPress={onPress} inPicture={t('dashboards.tile.notRead')}>
      {t('dashboards.tile.readFailed')}
    </TileLink>
  )
}
