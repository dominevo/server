/** Words somebody left for the house. */
import type { ReactElement } from 'react'
import { textSetting } from '../../dashboards/model/widget-name'
import { NoteTile } from '../tiles/NoteTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'

export function NoteCell(props: PageCellProps): ReactElement {
  const { widget, w, h } = props
  const text = useWords()
  return (
    <NoteTile
      size={{ w, h }}
      title={textSetting(widget, 'title') ?? text('dashboardsApp.widget.note')}
      words={textSetting(widget, 'text')}
      empty={text('dashboardsApp.note.empty')}
      onPress={pageTapOf(props)}
    />
  )
}
