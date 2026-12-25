/** Whatever goes wrong inside stays inside: the rest of the page keeps working. */
import { Component, type ErrorInfo, type ReactNode } from 'react'

export interface CellBoundaryProps {
  /** For the log: what crashed. */
  readonly name: string
  /** What the content is drawn from: when any of these is another one, it is tried again. */
  readonly drawnFrom: readonly unknown[]
  readonly fallback: (retry: () => void) => ReactNode
  readonly children: ReactNode
}

interface CellBoundaryState {
  readonly crashed: boolean
  readonly drawnFrom: readonly unknown[]
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((one, at) => Object.is(one, b[at]))

export class CellBoundary extends Component<CellBoundaryProps, CellBoundaryState> {
  override state: CellBoundaryState = { crashed: false, drawnFrom: this.props.drawnFrom }

  static getDerivedStateFromError(): Partial<CellBoundaryState> {
    return { crashed: true }
  }

  static getDerivedStateFromProps(
    { drawnFrom }: CellBoundaryProps,
    state: CellBoundaryState,
  ): CellBoundaryState | null {
    return same(drawnFrom, state.drawnFrom) ? null : { crashed: false, drawnFrom }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // The browser console is the only log a page has.
    console.error(`[dashboards] ${this.props.name} crashed`, error, info.componentStack)
  }

  private readonly retry = (): void => this.setState({ crashed: false })

  override render(): ReactNode {
    return this.state.crashed ? this.props.fallback(this.retry) : this.props.children
  }
}
