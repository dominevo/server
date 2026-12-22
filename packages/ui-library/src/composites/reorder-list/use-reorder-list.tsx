/**
 * Ordering a list of rows by hand (planning#1461): a handle per row that works by mouse, by
 * touch and from the keyboard, announced to screen readers. The hook owns the gesture; the
 * list's owner owns the order and decides what a new order means (a draft edit, a save).
 *
 * - Pointer: press the handle, move over the row the item should land on (it is highlighted),
 *   release to drop. Releasing outside, or a cancelled pointer, changes nothing. The handle
 *   alone sets `touch-action: none`, so the rest of the row still scrolls the page on a phone.
 * - Keyboard: with the handle focused, Space picks the item up, the arrow keys move it (each
 *   step is reported to `onReorder`), Space drops it, Escape puts it back.
 *
 * The ids are the reorderable rows only, in the order shown; rows the owner keeps out of the
 * order (a fixed first block, a filtered-out row) are mapped back by the owner.
 */
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ENGLISH_REORDER_LABELS, type ReorderLabels } from './labels'
import { moveItem, rowIndexAt } from './move'

export type ReorderId = string | number

export interface UseReorderListOptions<Id extends ReorderId> {
  /** The reorderable rows, in the order they are shown. */
  readonly ids: readonly Id[]
  /** The new order, whole: once on a drop, once per keyboard step, once to undo with Escape. */
  readonly onReorder: (next: readonly Id[]) => void
  readonly labels?: ReorderLabels
  /** A list being saved, or not read yet: no handle acts. */
  readonly disabled?: boolean
}

export interface ReorderList<Id extends ReorderId> {
  readonly ids: readonly Id[]
  readonly disabled: boolean
  readonly labels: ReorderLabels
  readonly activeId: Id | null
  /** The row a pointer drag would drop on. */
  readonly targetId: Id | null
  /** A class for a row's `<tr>`: the picked row dims, the row it would land on is lit. */
  readonly rowClassName: (id: Id) => string | undefined
  /** The announcements; render it once, anywhere the list lives. */
  readonly liveRegion: ReactNode
  /** @internal what `ReorderHandle` binds. */
  readonly bind: (id: Id, name: string) => HandleBinding
}

export interface HandleBinding {
  readonly ref: (node: HTMLButtonElement | null) => void
  readonly onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void
  readonly onPointerMove: (e: PointerEvent<HTMLButtonElement>) => void
  readonly onPointerUp: (e: PointerEvent<HTMLButtonElement>) => void
  readonly onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => void
  readonly onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void
  readonly onKeyUp: (e: KeyboardEvent<HTMLButtonElement>) => void
  readonly onBlur: () => void
  readonly picked: boolean
  readonly position: number
}

type Gesture<Id extends ReorderId> = {
  readonly id: Id
  readonly mode: 'pointer' | 'keyboard'
  /** The order the gesture started from: Escape and a cancelled pointer go back to it. */
  readonly origin: readonly Id[]
}

export function useReorderList<Id extends ReorderId>(
  options: UseReorderListOptions<Id>,
): ReorderList<Id> {
  const { ids, onReorder, disabled = false } = options
  const labels = options.labels ?? ENGLISH_REORDER_LABELS
  const [gesture, setGesture] = useState<Gesture<Id> | null>(null)
  const [targetId, setTargetId] = useState<Id | null>(null)
  const [message, setMessage] = useState('')
  const handles = useRef(new Map<Id, HTMLButtonElement>())
  const names = useRef(new Map<Id, string>())
  const latest = useRef({ ids, onReorder, labels, gesture, targetId, disabled })
  latest.current = { ids, onReorder, labels, gesture, targetId, disabled }

  // A list that is disabled mid-gesture (a save started) ends the gesture: nothing more is
  // reordered by it, whichever way it was held.
  const holding = gesture !== null
  useEffect(() => {
    if (disabled && holding) {
      setGesture(null)
      setTargetId(null)
    }
  }, [disabled, holding])

  const nameOf = (id: Id): string => names.current.get(id) ?? String(id)
  const say = (text: string): void => setMessage(text)

  // A keyboard move re-orders the DOM; keep the focus on the handle that is being moved.
  const keyboardId = gesture?.mode === 'keyboard' ? gesture.id : null
  const orderKey = ids.join('\u0000')
  useEffect(() => {
    if (keyboardId === null) return
    const node = handles.current.get(keyboardId)
    if (node !== undefined && document.activeElement !== node) node.focus()
  }, [keyboardId, orderKey])

  const finish = (): void => {
    setGesture(null)
    setTargetId(null)
  }

  const rowOf = (id: Id): HTMLElement | null => {
    const node = handles.current.get(id)
    return node === undefined ? null : node.closest<HTMLElement>('tr, [data-reorder-row]')
  }

  const targetAt = (y: number): Id | null => {
    const rows = latest.current.ids.map((id) => ({ id, el: rowOf(id) }))
    const live = rows.filter((r): r is { id: Id; el: HTMLElement } => r.el !== null)
    const index = rowIndexAt(
      live.map((r) => r.el.getBoundingClientRect()),
      y,
    )
    return index < 0 ? null : (live[index]?.id ?? null)
  }

  const bind = (id: Id, name: string): HandleBinding => {
    names.current.set(id, name)
    const position = ids.indexOf(id) + 1
    const at = (): number => latest.current.ids.indexOf(id)
    const keyboardStep = (delta: number): void => {
      if (latest.current.disabled) return
      const from = at()
      const next = moveItem(latest.current.ids, from, from + delta)
      if (next === latest.current.ids) return
      latest.current.onReorder(next)
      say(latest.current.labels.moved(nameOf(id), from + delta + 1, next.length))
    }
    return {
      ref: (node) => {
        if (node === null) handles.current.delete(id)
        else handles.current.set(id, node)
      },
      picked: gesture?.id === id,
      position,
      onPointerDown: (e) => {
        if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return
        e.preventDefault()
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // A pointer that is already gone cannot be captured; the gesture still ends on its up or cancel.
        }
        setGesture({ id, mode: 'pointer', origin: latest.current.ids })
        setTargetId(id)
      },
      onPointerMove: (e) => {
        const g = latest.current.gesture
        if (g === null || g.mode !== 'pointer' || g.id !== id) return
        const next = targetAt(e.clientY)
        if (next !== latest.current.targetId) setTargetId(next)
      },
      onPointerUp: (e) => {
        const g = latest.current.gesture
        if (g === null || g.mode !== 'pointer' || g.id !== id) return
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId)
        const target = targetAt(e.clientY)
        finish()
        if (latest.current.disabled || target === null || target === id) return
        const next = moveItem(latest.current.ids, at(), latest.current.ids.indexOf(target))
        latest.current.onReorder(next)
        say(latest.current.labels.dropped(nameOf(id), next.indexOf(id) + 1, next.length))
      },
      onPointerCancel: () => {
        const g = latest.current.gesture
        if (g === null || g.mode !== 'pointer' || g.id !== id) return
        finish()
        say(latest.current.labels.cancelled(nameOf(id)))
      },
      onKeyDown: (e) => {
        if (disabled) return
        const g = latest.current.gesture
        const mine = g !== null && g.mode === 'keyboard' && g.id === id
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          if (mine) {
            finish()
            say(latest.current.labels.dropped(nameOf(id), at() + 1, latest.current.ids.length))
          } else if (g === null) {
            setGesture({ id, mode: 'keyboard', origin: latest.current.ids })
            say(latest.current.labels.pickedUp(nameOf(id), at() + 1, latest.current.ids.length))
          }
          return
        }
        if (!mine) return
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          e.preventDefault()
          keyboardStep(-1)
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
          e.preventDefault()
          keyboardStep(1)
        } else if (e.key === 'Home') {
          e.preventDefault()
          keyboardStep(-at())
        } else if (e.key === 'End') {
          e.preventDefault()
          keyboardStep(latest.current.ids.length)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          if (!latest.current.disabled) latest.current.onReorder(g.origin)
          finish()
          say(latest.current.labels.cancelled(nameOf(id)))
        }
      },
      // A button fires its click on the key's release: the keydown already acted.
      onKeyUp: (e) => {
        if (e.key === ' ') e.preventDefault()
      },
      onBlur: () => {
        const g = latest.current.gesture
        if (g === null || g.mode !== 'keyboard' || g.id !== id) return
        // A keyboard move re-parents the row and blurs the button for a moment; only a real leave drops.
        setTimeout(() => {
          const node = handles.current.get(id)
          if (node === undefined || document.activeElement !== node) {
            if (latest.current.gesture?.id === id) finish()
          }
        }, 0)
      },
    }
  }

  return {
    ids,
    disabled,
    labels,
    activeId: gesture?.id ?? null,
    targetId,
    rowClassName: (id) => {
      if (gesture === null) return undefined
      if (gesture.id === id) return 'opacity-60'
      return gesture.mode === 'pointer' && targetId === id ? 'bg-primary/10' : undefined
    },
    liveRegion: (
      <div
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-testid="reorder-live-region"
      >
        {message}
      </div>
    ),
    bind,
  }
}
