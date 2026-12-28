/** What a walk writes down: the pages, tabs, dialogs and parts, and what is on each. */
import type ts from 'typescript'
import type { ApiCall } from './api.js'
import type { CodePlace, Destructive } from './model.js'
import type { LiveType } from './primitives.js'

export type SurfaceKind = 'page' | 'tab' | 'dialog' | 'part' | 'widget'

export interface ActionFact {
  readonly method: string
  readonly where: CodePlace
  /** The text of the control that asks it, and how far the call is from the control. */
  label: string | null
  distance: number
  destructive: boolean
  question: string | null
}

export interface LiveFact {
  readonly type: LiveType
  /** The component that draws it. */
  readonly owner: string
  readonly where: CodePlace
}

export interface SchemaFormFact {
  readonly owner: string
  readonly where: CodePlace
  readonly sources: Set<string>
}

export interface UnknownFact {
  readonly owner: string
  readonly what: string
  readonly where: CodePlace
  /** Where it was met; `null` = on no page. */
  readonly surface: Surface | null
}

export interface FieldFact {
  readonly label: string
  readonly where: CodePlace
}

export interface Surface {
  readonly kind: SurfaceKind
  /** What the id is made of: an address, a text key, a component. */
  readonly key: string
  /** The component it is in, for two that would have the same key. */
  readonly owner: string
  readonly name: string
  readonly where: CodePlace
  readonly parent: Surface | null
  readonly shownWhen: readonly string[]
  readonly addon: string | null
  readonly alsoIn: Set<Surface>
  readonly tabs: Map<string, Surface>
  readonly actions: Map<string, ActionFact>
  readonly data: Map<string, CodePlace>
  readonly live: Map<string, LiveFact>
  readonly forms: Map<string, SchemaFormFact>
  readonly fields: Map<string, FieldFact>
  readonly controls: Set<string>
  readonly sections: Set<string>
  /** Names of the values it shows. */
  readonly shows: Set<string>
  /** Headings of the columns of its tables. */
  readonly columns: Set<string>
}

export type SurfaceStart = Pick<Surface, 'kind' | 'key' | 'owner' | 'name' | 'where'> &
  Partial<Pick<Surface, 'parent' | 'shownWhen' | 'addon'>>

export const newSurface = (start: SurfaceStart): Surface => ({
  parent: null,
  shownWhen: [],
  addon: start.parent?.addon ?? null,
  ...start,
  alsoIn: new Set(),
  tabs: new Map(),
  actions: new Map(),
  data: new Map(),
  live: new Map(),
  forms: new Map(),
  fields: new Map(),
  controls: new Set(),
  sections: new Set(),
  shows: new Set(),
  columns: new Set(),
})

export const placeOf = (node: ts.Node): CodePlace => {
  const source = node.getSourceFile()
  return {
    file: source.fileName,
    line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
  }
}

export interface AskedBy {
  readonly label: string | null
  readonly distance: number
  /** The title of the question asked before, `''` for one without; `null` = nothing is asked. */
  readonly question: string | null
}

export function addAction(surface: Surface, call: ApiCall, by: AskedBy, where: CodePlace): void {
  const known = surface.actions.get(call.method)
  if (known === undefined) {
    surface.actions.set(call.method, {
      method: call.method,
      where,
      label: by.label,
      distance: by.label === null ? Number.POSITIVE_INFINITY : by.distance,
      destructive: by.question !== null,
      question: by.question,
    })
    return
  }
  known.destructive ||= by.question !== null
  known.question ||= by.question
  if (by.label !== null && by.distance < known.distance) {
    known.label = by.label
    known.distance = by.distance
  }
}

export const destructiveOf = (fact: ActionFact, access: string | null): Destructive | null => {
  if (fact.destructive) return 'asks'
  return access === 'delete' ? 'no-question' : null
}
