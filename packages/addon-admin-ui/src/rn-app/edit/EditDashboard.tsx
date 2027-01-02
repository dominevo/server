/**
 * A dashboard being arranged on the phone. It works on a draft: nothing reaches the hub before Done,
 * Discard gives the draft up (and asks, when there is something to lose), the shell's Back is Discard,
 * and a save that did not happen leaves the draft as it is and says why.
 */
import { dashboardBackgroundOf } from '@dominevo/types/client'
import {
  KitScreenScroll,
  useCapClient,
  useConfirm,
  useHostBack,
  useKitTheme,
} from '@dominevo/viewer-kit'
import {
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Pressable } from 'react-native'
import type { Dashboard, DashboardsPort } from '../../dashboards/data/port'
import { useSaveDraftOver } from '../../dashboards/data/use-dashboards'
import { useEditorWith } from '../../dashboards/edit/use-editor'
import { widgetsOf } from '../../dashboards/model/visibility'
import type { Commander } from '../commands/use-commander'
import { createDashboardWrites } from '../hub-reads'
import { SelectionBar } from '../kit-parts'
import { PERSON } from '../native-host'
import { DashboardPageView } from '../page/DashboardPageView'
import { PageBackground } from '../page/PageBackground'
import { useWords } from '../words'
import { AddSheet } from './add/AddSheet'
import type { Arranging } from './ArrangeGrid'
import { isCanvasTap, type PressPoint, pressPointOf } from './canvas-tap'
import { EditHeader, type PageNavigation } from './EditHeader'
import { SaveProblemNote } from './SaveProblemNote'
import {
  type ArrangedPage,
  IN_PLACE,
  type InPlaceEnd,
  TILE_SHEETS,
  type TileSheetKind,
  tileActions,
} from './tile-sheets'

interface EditDashboardProps {
  /** What the hub held when the person began. */
  readonly dashboard: Dashboard
  readonly pageId: string
  readonly judge: DashboardsPort['judgeConditions']
  readonly old: boolean
  readonly since: number | null
  readonly commander: Commander
  readonly sheet: number | null
  readonly onSheet: Dispatch<SetStateAction<number | null>>
  /** Saved, or given up: the dashboard is looked at again, on the page that was being arranged. */
  readonly onDone: (pageId: string) => void
}

const NO_TITLES: ReadonlyMap<string, string> = new Map()
const nowhere = (): void => {}

export function EditDashboard(props: EditDashboardProps): ReactElement {
  const { dashboard, pageId, judge, old, since, commander, sheet, onSheet, onDone } = props
  const { spacing } = useKitTheme()
  const text = useWords()
  const confirm = useConfirm()
  const client = useCapClient()
  const port = useMemo(() => createDashboardWrites(client), [client])
  const { save: send } = useSaveDraftOver(PERSON, port)
  const editor = useEditorWith({ dashboard, pageId, onSaved: onDone }, send)
  const { page, dirty, saving, problem, selectedId, select, edit } = editor
  const [open, setOpen] = useState<TileSheetKind | null>(null)
  /** The section something is being added to. */
  const [adding, setAdding] = useState<string | null>(null)
  const chosen = useMemo(
    () => widgetsOf(page).find(({ id }) => id === selectedId),
    [page, selectedId],
  )

  // The name is changed on the page itself, in the place of its tiles; the rest opens over them.
  const inPlace = open !== null && IN_PLACE.has(open)
  const ending = useRef<InPlaceEnd | null>(null)
  const pressedAt = useRef<PressPoint | null>(null)
  const drafted = useRef(editor.draft)
  useEffect(() => {
    drafted.current = editor.draft
  }, [editor.draft])
  const latest = useCallback(
    (widgetId: string) =>
      drafted.current.content.pages.flatMap(widgetsOf).find(({ id }) => id === widgetId),
    [],
  )
  const done = (): void => {
    // While a name is typed, Done ends the naming: the name stays in the draft, nothing is saved yet.
    if (inPlace) return ending.current?.()
    if (dirty) editor.save()
    else onDone(page.id)
  }
  const discard = async (): Promise<void> => {
    // While a name is typed, Discard drops what was typed and nothing else.
    if (inPlace) return setOpen(null)
    if (!dirty) return onDone(page.id)
    const agreed = await confirm({
      title: text('dashboardsApp.edit.discardTitle'),
      message: text('dashboardsApp.edit.discardBody'),
      confirmLabel: text('dashboardsApp.edit.discardConfirm'),
      cancelLabel: text('dashboardsApp.edit.keep'),
      destructive: true,
    })
    if (agreed) onDone(page.id)
  }
  // The shell's Back never leaves the app with a draft in it: it closes what is open, else it is
  // Discard, which asks when there is something to lose. While the dashboard is sent it does nothing.
  useHostBack(() => {
    if (saving) return true
    if (adding !== null) setAdding(null)
    else if (open !== null && !inPlace) setOpen(null)
    else void discard()
    return true
  })
  const remove = (): void => {
    if (selectedId === null) return
    select(null)
    edit({ type: 'delete-widget', widgetId: selectedId })
  }
  const choose = useCallback((id: string) => select(id), [select])
  const Sheet = open === null ? null : TILE_SHEETS[open]
  // Drawn by the page, which knows what each device says.
  const over = useCallback(
    (arranged: ArrangedPage): ReactNode =>
      adding !== null ? (
        <AddSheet page={arranged} sectionId={adding} edit={edit} onClose={() => setAdding(null)} />
      ) : Sheet && chosen ? (
        <Sheet
          widget={chosen}
          page={arranged}
          edit={edit}
          onClose={() => setOpen(null)}
          latest={latest}
          ending={ending}
        />
      ) : null,
    [Sheet, chosen, edit, latest, adding],
  )
  const add = useCallback(
    (sectionId: string) => {
      select(null)
      setAdding(sectionId)
    },
    [select],
  )
  const arranging = useMemo<Arranging>(
    () => ({
      selectedId,
      onSelect: choose,
      onEdit: edit,
      // Not while the dashboard is sent: what is added then would not be in what was sent.
      ...(!saving && { onAdd: add }),
      ...(inPlace ? { instead: over } : { over }),
    }),
    [selectedId, choose, edit, over, inPlace, add, saving],
  )
  const actions = tileActions({
    widget: chosen,
    sheets: TILE_SHEETS,
    text,
    onSheet: setOpen,
    onRemove: remove,
  })
  const barred = chosen !== undefined && !saving && !inPlace
  const drawnPages = editor.draft.content.pages
  // The draft is the whole dashboard's: another page is shown, and what was arranged on this one stays.
  const pages: PageNavigation | undefined =
    drawnPages.length > 1 && !inPlace && !saving
      ? {
          names: drawnPages.map(({ id, title: name }) => ({ id, title: name })),
          chosenId: page.id,
          onChoose: (id) => {
            setOpen(null)
            editor.showPage(id)
          },
        }
      : undefined
  const title = dashboard.content.pages.length > 1 ? page.title : editor.draft.content.title
  return (
    <PageBackground preset={dashboardBackgroundOf(page)}>
      <EditHeader
        title={title}
        saving={saving}
        onDiscard={() => void discard()}
        onDone={done}
        pages={pages}
      />
      {problem ? (
        <SaveProblemNote
          problem={problem}
          onReload={editor.reload}
          onKeepEditing={editor.keepEditing}
        />
      ) : null}
      {/* The kit's bar keeps its own room: the scroller under it ends above the panel. */}
      <SelectionBar look="soft" actions={actions} visible={barred} testID="selection-bar">
        <KitScreenScroll contentContainerStyle={{ flexGrow: 1 }}>
          {/* A tap beside the tiles lets the chosen one go; a tile takes its own tap before this does. */}
          <Pressable
            testID="edit-canvas"
            accessible={false}
            // Not while something of the tile is open: a tap in it or beside it is not a tap on the page.
            onPointerDown={({ nativeEvent }) => {
              pressedAt.current = pressPointOf(nativeEvent)
            }}
            onPress={
              open === null
                ? (event) => {
                    const began = pressedAt.current
                    pressedAt.current = null
                    const ended = event === undefined ? null : pressPointOf(event.nativeEvent)
                    // A stretch or a carry let go with a mouse is no tap on the page.
                    if (isCanvasTap(began, ended)) select(null)
                  }
                : undefined
            }
            style={{ flexGrow: 1, padding: spacing.lg, gap: spacing.lg }}
          >
            <DashboardPageView
              key={page.id}
              page={page}
              judge={judge}
              old={old}
              since={since}
              commander={commander}
              sheet={sheet}
              onSheet={onSheet}
              pageTitles={NO_TITLES}
              onPage={nowhere}
              arranging={arranging}
            />
          </Pressable>
        </KitScreenScroll>
      </SelectionBar>
    </PageBackground>
  )
}
