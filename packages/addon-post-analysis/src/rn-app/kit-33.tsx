/**
 * kit-33 — the row swipe and the picture on a filter chip (host API 33), used when the viewer has them and left out
 * when it does not: the row's menu and the plain chip remain. The kit types this app compiles against do not carry
 * them yet, so their shapes are stated here behind a check of what is really there. The chip's `leading` cannot be
 * seen from outside; it came with `SwipeRow`, which can.
 */
import React from 'react'
import * as kit from '@dominevo/viewer-kit'
import type { DataListMenuItem } from '@dominevo/viewer-kit'
import { FilterChip } from './kit24.js'

interface SwipeRowProps {
  readonly actions: readonly DataListMenuItem[]
  readonly enabled?: boolean
  readonly children: React.ReactNode
}
interface SwipeAccessibility {
  readonly accessibilityActions?: readonly { readonly name: string; readonly label?: string }[]
  readonly onAccessibilityAction?: (event: {
    readonly nativeEvent: { readonly actionName: string }
  }) => void
}
interface SwipeKit {
  readonly SwipeRow: (props: SwipeRowProps) => React.ReactElement
  readonly swipeAccessibility: (actions: readonly DataListMenuItem[]) => SwipeAccessibility
}

export function supportsSwipe(host: object): host is SwipeKit {
  return (
    'SwipeRow' in host &&
    typeof host.SwipeRow === 'function' &&
    'swipeAccessibility' in host &&
    typeof host.swipeAccessibility === 'function'
  )
}
const host: object = kit
const swipe: SwipeKit | null = supportsSwipe(host) ? host : null

/** A row with one or two actions behind a swipe; the row alone on a viewer without it. */
export function RowSwipe(props: SwipeRowProps): React.JSX.Element {
  return swipe === null ? <>{props.children}</> : <swipe.SwipeRow {...props} />
}

/** The same actions for a screen reader, for the row's own Pressable. */
export function swipeProps(actions: readonly DataListMenuItem[]): SwipeAccessibility {
  return swipe === null ? {} : swipe.swipeAccessibility(actions)
}

type ChipProps = React.ComponentProps<typeof FilterChip>
/** The kit's chip with a small picture before its name where the viewer draws one. */
export function FaceChip({
  face,
  ...chip
}: ChipProps & { readonly face: React.ReactNode }): React.JSX.Element {
  const leading = swipe === null || face === null ? {} : { leading: face }
  return <FilterChip {...chip} {...leading} />
}
