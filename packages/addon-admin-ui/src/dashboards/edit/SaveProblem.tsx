/** Why nothing was saved, and what the person can do. The draft is never touched here. */
import { DASHBOARD_BOUNDS, type DashboardContent } from '@dominevo/types/client'
import { Button, ErrorBox } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageTiles } from '../data/page-tiles'
import { textSetting } from '../widgets/widget-props'
import type { SaveProblem as Problem } from './use-editor'

/** A refused device by what the person sees of it: its title, its name, else its kind and page. */
export function refusedNames(
  content: DashboardContent,
  deviceIds: readonly number[],
  tiles: Pick<PageTiles, 'tileOf'>,
  t: TFunction,
): readonly string[] {
  return deviceIds.map((deviceId) => {
    const read = tiles.tileOf(deviceId)
    const uses = content.pages.flatMap((page) =>
      page.sections
        .flatMap(({ widgets }) => widgets)
        .filter(({ devices }) => devices.includes(deviceId))
        .map((widget) => ({ widget, page })),
    )
    const titled = uses.map(({ widget }) => textSetting(widget, 'title')).find(Boolean)
    if (titled !== undefined) return titled
    if (read.status === 'ok') return read.tile.name
    const page = uses[0]?.page.title ?? ''
    return t('dashboards.edit.problem.deviceOnPage', { id: deviceId, page })
  })
}

const kilobytes = (bytes: number): number => Math.ceil(bytes / 1024)

/** The hub says what is wrong with a document in its own words; too large is known here as well. */
function invalidText(content: DashboardContent, message: string, t: TFunction): string {
  const { bytes: most } = DASHBOARD_BOUNDS
  const bytes = new TextEncoder().encode(JSON.stringify(content)).length
  if (bytes <= most) return t('dashboards.edit.problem.invalid', { message })
  const sizes = { size: kilobytes(bytes), max: kilobytes(most) }
  return t('dashboards.edit.problem.tooLarge', sizes)
}

interface ProblemText {
  readonly title: string
  readonly message: string
  readonly variant: 'warning' | 'danger'
}

function textOf(
  problem: Problem,
  content: DashboardContent,
  names: (ids: readonly number[]) => string,
  t: TFunction,
): ProblemText {
  const title = t('dashboards.edit.problem.title')
  if (problem.status === 'conflict') {
    return {
      title: t('dashboards.edit.problem.conflictTitle'),
      message: t('dashboards.edit.problem.conflict'),
      variant: 'warning',
    }
  }
  if (problem.status === 'refused') {
    switch (problem.code) {
      case 'invalid':
        return { title, message: invalidText(content, problem.message, t), variant: 'danger' }
      case 'not-allowed':
        return { title, message: t('dashboards.edit.problem.notAllowed'), variant: 'danger' }
      case 'admin-only':
        return { title, message: t('dashboards.edit.problem.adminOnly'), variant: 'danger' }
      case 'device-not-visible':
      case 'device-not-allowed': {
        const devices = names(problem.deviceIds)
        const key = problem.code === 'device-not-visible' ? 'notVisible' : 'deviceNotAllowed'
        return {
          title,
          message: t(`dashboards.edit.problem.${key}`, { devices }),
          variant: 'danger',
        }
      }
    }
  }
  switch (problem.cause.code) {
    case 'not-ready':
      return { title, message: t('dashboards.edit.problem.notReady'), variant: 'warning' }
    case 'not-sent':
      return { title, message: t('dashboards.edit.problem.notSent'), variant: 'warning' }
    case 'no-access':
      return { title, message: t('dashboards.edit.problem.noAccess'), variant: 'danger' }
    case 'hub-error': {
      const { message } = problem.cause
      const said = t('dashboards.edit.problem.hubError', { message })
      return { title, message: said, variant: 'danger' }
    }
    case 'not-found':
      return { title, message: t('dashboards.edit.problem.notFound'), variant: 'danger' }
    case 'error':
      return { title, message: t('dashboards.edit.problem.noAnswer'), variant: 'danger' }
  }
}

export interface SaveProblemProps {
  readonly problem: Problem
  readonly content: DashboardContent
  readonly tiles: Pick<PageTiles, 'tileOf'>
  readonly onReload: () => void
  readonly onKeepMine: () => void
}

export function SaveProblem(props: SaveProblemProps): ReactNode {
  const { problem, content, tiles, onReload, onKeepMine } = props
  const { t } = useTranslation()
  const names = (ids: readonly number[]): string => refusedNames(content, ids, tiles, t).join(', ')
  const { title, message, variant } = textOf(problem, content, names, t)
  return (
    <div className="mb-4">
      <ErrorBox
        variant={variant}
        title={title}
        message={
          problem.status === 'conflict' ? (
            <>
              {message}
              <span className="mt-2.5 flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onReload}>
                  {t('dashboards.edit.problem.reload')}
                </Button>
                <Button type="button" size="sm" onClick={onKeepMine}>
                  {t('dashboards.edit.problem.keepMine')}
                </Button>
              </span>
            </>
          ) : (
            message
          )
        }
      />
    </div>
  )
}
