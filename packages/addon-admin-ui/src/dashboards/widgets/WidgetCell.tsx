/** One widget in its cell. Whatever goes wrong inside stays inside: the others keep working. */
import type { DashboardWidget } from '@dominevo/types/client'
import { ArrowUpCircle, Puzzle, TriangleAlert } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { coreWidgetOf } from './registry'
import { MissingTile } from './TileCard'
import { textSetting } from './widget-props'

interface CellBoundaryProps {
  /** The widget as stored: a changed one is tried again. */
  readonly widget: DashboardWidget
  readonly fallback: ReactNode
  readonly children: ReactNode
}

interface CellBoundaryState {
  readonly crashed: boolean
  readonly widget: DashboardWidget
}

class CellBoundary extends Component<CellBoundaryProps, CellBoundaryState> {
  override state: CellBoundaryState = { crashed: false, widget: this.props.widget }

  static getDerivedStateFromError(): Partial<CellBoundaryState> {
    return { crashed: true }
  }

  static getDerivedStateFromProps(
    { widget }: CellBoundaryProps,
    state: CellBoundaryState,
  ): CellBoundaryState | null {
    return widget === state.widget ? null : { crashed: false, widget }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const { widget } = this.props
    // The browser console is the only log a page has.
    console.error(`[dashboards] widget ${widget.widgetId} crashed`, error, info.componentStack)
  }

  override render(): ReactNode {
    return this.state.crashed ? this.props.fallback : this.props.children
  }
}

function UnknownWidget({ widget }: { readonly widget: DashboardWidget }): ReactNode {
  const { t } = useTranslation()
  const newer = widget.source === 'core'
  return (
    <MissingTile
      icon={newer ? ArrowUpCircle : Puzzle}
      name={textSetting(widget, 'title') ?? t('dashboards.widget.unknown')}
      line={t(newer ? 'dashboards.widget.needsUpdate' : 'dashboards.widget.notDrawn')}
    />
  )
}

export function WidgetCell({ widget }: { readonly widget: DashboardWidget }): ReactNode {
  const { t } = useTranslation()
  const known = coreWidgetOf(widget)
  if (!known) return <UnknownWidget widget={widget} />
  const Widget = known.component
  return (
    <CellBoundary
      widget={widget}
      fallback={
        <MissingTile
          icon={TriangleAlert}
          name={textSetting(widget, 'title') ?? t(`dashboards.widget.${widget.widgetId}`)}
          line={t('dashboards.widget.crashed')}
        />
      }
    >
      <Widget widget={widget} />
    </CellBoundary>
  )
}
