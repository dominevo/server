import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MissingTile, TileLink } from './TileCard'

export interface CrashedTileProps {
  readonly name: string
  readonly retry: () => void
}

/** What a cell shows when the widget in it failed. */
export function CrashedTile({ name, retry }: CrashedTileProps): ReactNode {
  const { t } = useTranslation()
  return (
    <MissingTile
      icon={TriangleAlert}
      name={name}
      line={
        <>
          {t('dashboards.widget.crashed')}{' '}
          <TileLink onPress={retry} inPicture={null}>
            {t('dashboards.retry')}
          </TileLink>
        </>
      }
    />
  )
}
