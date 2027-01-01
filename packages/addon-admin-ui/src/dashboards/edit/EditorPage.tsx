/**
 * The editor of a dashboard. Everything done here changes a draft in this page; the hub hears of it
 * once, when the person saves.
 */
import {
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardSection,
  dashboardBackgroundOf,
} from '@dominevo/types/client'
import { newId } from '../model/new-id'
import { Button, cn, useConfirm } from '@dominevo/ui-library'
import { Plus } from 'lucide-react'
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/auth-context'
import { useFoldMenuWhileOpen } from '../../hooks/use-menu-fold'
import { AutoWidgetsContext, autoItemsOf, useAutoWidgetsRead } from '../data/auto-widgets'
import { FollowedContext, useFollowedRead } from '../data/followed'
import { PageTilesContext } from '../data/page-tiles'
import type { Dashboard } from '../data/port'
import { useDashboardToEdit } from '../data/use-dashboards'
import { useWidgetTiles } from '../data/widget-tiles'
import type { GridCanvasHandle } from '../grid/GridCanvas'
import { breakpointOf } from '../model/breakpoints'
import { conditionsOf, devicesRead, widgetsOf } from '../model/visibility'
import { type DashboardBase, dashboardPath, isOverView } from '../view/dashboard-path'
import { StaleNotice } from '../view/PageCanvas'
import { devicesOf } from '../view/page-parts'
import { LoadingPage } from '../view/states'
import { useAddonWidgetsReread } from '../widgets/use-addon-widgets'
import { CatalogueColumn } from './CataloguePanels'
import { EditorCanvas } from './EditorCanvas'
import { EditorDialogs, type EditorQuestion } from './EditorDialogs'
import { EditorHeader } from './EditorHeader'
import { EditorPages } from './EditorPages'
import { SaveProblem } from './SaveProblem'
import { type AddStep, useAdditions } from './use-additions'
import { type Editor, useEditor } from './use-editor'
import { useLeaveGuard } from './use-leave-guard'

/** Narrower, the catalogue would take the room of the page: it opens over it instead. */
const CATALOGUE_BESIDE_PX = 1000

/** A page drawn for a smaller size than the one it is edited on. */
const CANVAS_WIDTH: Readonly<Record<DashboardBreakpoint, string>> = {
  phone: 'max-w-97.5',
  tablet: 'max-w-224',
  desktop: 'max-w-none',
}

export interface EditorPageProps {
  readonly callerId: string
  readonly base: DashboardBase
  readonly id: string
  readonly pageId: string | undefined
  readonly width: number
}

/** Opens the editor on what the hub holds now, and keeps the draft whatever is read later. */
export function EditorPage(props: EditorPageProps): ReactNode {
  const { callerId, base, id, pageId } = props
  const toEdit = useDashboardToEdit(callerId, id)
  const [started, setStarted] = useState<Dashboard | null>(null)
  if (started === null && toEdit.status === 'ready') setStarted(toEdit.dashboard)
  const dashboard = started ?? (toEdit.status === 'ready' ? toEdit.dashboard : null)
  if (dashboard === null) {
    // The view says why there is nothing to edit.
    if (toEdit.status === 'none') return <Navigate to={dashboardPath(base, id, pageId)} replace />
    return <LoadingPage />
  }
  if (dashboard.access === 'view') return <Navigate to={dashboardPath(base, id, pageId)} replace />
  return <OpenEditor {...props} dashboard={dashboard} />
}

interface PageQuestions {
  readonly question: EditorQuestion | null
  readonly ask: (question: EditorQuestion | null) => void
  readonly renameSection: (section: DashboardSection) => void
  readonly renamePage: (page: DashboardPage) => void
  readonly renameDashboard: () => void
  readonly deletePage: (page: DashboardPage) => Promise<void>
}

function useQuestions({ draft, edit }: Editor): PageQuestions {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const [question, ask] = useState<EditorQuestion | null>(null)
  const renameSection = useCallback(
    ({ id, title, icon }: DashboardSection) =>
      ask({
        kind: 'rename',
        target: { kind: 'section', id },
        start: { title, icon: icon ?? null },
      }),
    [],
  )
  const renamePage = (page: DashboardPage): void => {
    const { id, title, icon } = page
    const start = { title, icon: icon ?? null, background: dashboardBackgroundOf(page) }
    ask({ kind: 'rename', target: { kind: 'page', id }, start })
  }
  const renameDashboard = (): void => {
    const { title, icon } = draft.content
    ask({ kind: 'rename', target: { kind: 'dashboard' }, start: { title, icon: icon ?? null } })
  }
  const deletePage = async ({ id, title, sections }: DashboardPage): Promise<void> => {
    const sure =
      sections.length === 0 ||
      (await confirm({
        title: t('dashboards.edit.deletePage.title', { title }),
        message: t('dashboards.edit.deletePage.message'),
        confirmLabel: t('dashboards.edit.deletePage.confirm'),
        cancelLabel: t('dashboards.edit.cancel'),
        variant: 'danger',
      }))
    if (sure) edit({ type: 'delete-page', pageId: id })
  }
  return { question, ask, renameSection, renamePage, renameDashboard, deletePage }
}

/** The device a dialog draws: it may not be on the page, and is read with the ones that are. */
function askedDevice(question: EditorQuestion | null, step: AddStep | null): number | undefined {
  if (step?.kind === 'style') return step.widget.devices[0]
  return question?.kind === 'settings' || question?.kind === 'chip' ? question.deviceId : undefined
}

interface OpenEditorProps extends EditorPageProps {
  readonly dashboard: Dashboard
}

function OpenEditor(props: OpenEditorProps): ReactNode {
  const { callerId, base, id, pageId, width, dashboard } = props
  const { t } = useTranslation()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const overView = isOverView(useLocation().state)
  const { user } = useAuth()
  const isAdmin = user?.isAdmin === true
  // Inside the admin layout the menu, the page and the catalogue do not fit side by side.
  useFoldMenuWhileOpen(base === '/dashboards')
  const narrow = breakpointOf(width) === 'phone'
  // The size the person was looking at. The menu, folded or opened, changes the width of the page:
  // only the size switch changes what is edited.
  const [breakpoint, setBreakpoint] = useState(() => breakpointOf(width))
  // A narrow page edits the phone size alone, until another one was opened in this visit: from then
  // on the switch stays, to say which size is edited and to go back to the other.
  const [otherSizeOpened, setOtherSizeOpened] = useState(breakpoint !== 'phone')
  const hasSizes = !narrow || otherSizeOpened
  const showSize = (size: DashboardBreakpoint): void => {
    setBreakpoint(size)
    if (size !== 'phone') setOtherSizeOpened(true)
  }

  const leaveTo = useRef<(pageId: string) => void>(() => undefined)
  const onSaved = useCallback((shown: string) => leaveTo.current(shown), [])
  const editor = useEditor({ callerId, dashboard, pageId, onSaved })
  const { draft, page, dirty, problem } = editor
  const { mayLeave, leaving } = useLeaveGuard({ dirty, saving: editor.saving })
  leaveTo.current = (shown) =>
    leaving(() => {
      // The view under the editor shows the page the editor was opened on.
      if (overView && shown === pageId) return void navigate(-1)
      void navigate(dashboardPath(base, id, shown), { replace: true })
    })

  const grid = useRef<GridCanvasHandle>(null)
  const inView = useCallback(() => grid.current?.sectionInView() ?? null, [])
  const cellPx = useCallback(() => grid.current?.cellPx() ?? null, [])
  const additions = useAdditions(editor, breakpoint, inView)
  const questions = useQuestions(editor)
  const { question, ask } = questions
  const openSettings = useCallback((widgetId: string) => ask({ kind: 'settings', widgetId }), [ask])
  // The editor says of a condition how its device is now.
  const onPage = useMemo(() => widgetsOf(page), [page])
  const autoItems = useMemo(() => autoItemsOf(onPage), [onPage])
  const auto = useAutoWidgetsRead(callerId, autoItems)
  const followed = useFollowedRead(callerId, onPage)
  const asked = askedDevice(question, additions.step)
  const own = useMemo(
    () => [...(asked === undefined ? [] : [asked]), ...devicesOf(page)],
    [page, asked],
  )
  const others = useMemo(
    () => [...devicesRead(conditionsOf(page)), ...auto.deviceIds, ...followed.deviceIds],
    [page, auto.deviceIds, followed.deviceIds],
  )
  const tiles = useWidgetTiles(callerId, own, others)
  useAddonWidgetsReread(page)
  const beside = width >= CATALOGUE_BESIDE_PX

  const cancel = async (): Promise<void> => {
    if (!(await mayLeave())) return
    // A page made in the draft is not on the hub.
    const kept = draft.baseline.pages.some((one) => one.id === page.id)
    leaveTo.current(kept ? page.id : (draft.baseline.pages[0]?.id ?? page.id))
  }
  const reload = async (): Promise<void> => {
    const sure = await confirm({
      title: t('dashboards.edit.problem.reload'),
      message: t('dashboards.edit.leave.message'),
      confirmLabel: t('dashboards.edit.problem.reload'),
      cancelLabel: t('dashboards.edit.leave.stay'),
      variant: 'danger',
    })
    if (sure) editor.reload()
  }

  return (
    <AutoWidgetsContext.Provider value={auto}>
      <FollowedContext.Provider value={followed}>
        <PageTilesContext.Provider value={tiles}>
          <EditorHeader
            title={draft.content.title}
            narrow={narrow}
            hasSizes={hasSizes}
            breakpoint={breakpoint}
            onBreakpoint={showSize}
            saving={editor.saving}
            dirty={dirty}
            onRename={questions.renameDashboard}
            onAddSection={additions.askSection}
            onCancel={() => void cancel()}
            onSave={editor.save}
          />
          <div className="flex flex-1 items-stretch">
            <div className={cn('min-w-0 flex-1', narrow ? 'px-3.5 pb-24 pt-3' : 'px-5 pb-24 pt-4')}>
              {problem && (
                <SaveProblem
                  problem={problem}
                  content={draft.content}
                  tiles={tiles}
                  onReload={() => void reload()}
                  onKeepMine={editor.keepMine}
                />
              )}
              <EditorPages
                pages={draft.content.pages}
                currentId={page.id}
                onShow={editor.showPage}
                onRename={questions.renamePage}
                onRenameDashboard={narrow && hasSizes ? questions.renameDashboard : undefined}
                onDelete={(one) => void questions.deletePage(one)}
                onAdd={() => ask({ kind: 'new-page' })}
              />
              <div className={cn('mx-auto mt-4 w-full', !narrow && CANVAS_WIDTH[breakpoint])}>
                <StaleNotice tiles={tiles} auto={auto} followed={followed} />
                <EditorCanvas
                  key={page.id}
                  ref={grid}
                  callerId={callerId}
                  isAdmin={isAdmin}
                  editor={editor}
                  breakpoint={breakpoint}
                  additions={additions}
                  onRenameSection={questions.renameSection}
                  onOpenSettings={openSettings}
                  onOpenChip={(chipId) =>
                    ask({
                      kind: 'chip',
                      chipId: chipId ?? newId(),
                      start: page.chips?.find((chip) => chip.id === chipId) ?? null,
                    })
                  }
                />
              </div>
            </div>
            {beside && (
              <CatalogueColumn
                isAdmin={isAdmin}
                additions={additions}
                onGrab={(event, offer) => grid.current?.grabNew(event, offer)}
              />
            )}
          </div>
          {!beside && (
            <div className="pointer-events-none sticky bottom-0 z-30 flex justify-center pb-5">
              <Button
                type="button"
                size="lg"
                className="pointer-events-auto rounded-full shadow-lg"
                onClick={() => additions.openCatalogue(null)}
              >
                <Plus className="size-4" aria-hidden />
                {t('dashboards.edit.add')}
              </Button>
            </div>
          )}
          <EditorDialogs
            callerId={callerId}
            isAdmin={isAdmin}
            editor={editor}
            additions={additions}
            breakpoint={breakpoint}
            question={question}
            onAsk={ask}
            cellPx={cellPx}
            onClose={() => ask(null)}
          />
        </PageTilesContext.Provider>
      </FollowedContext.Provider>
    </AutoWidgetsContext.Provider>
  )
}
