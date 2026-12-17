/**
 * The ONE control that links a numeric step field to a variable. A field that
 * takes a number (a wait's amount, a repeat's count, a probe's port, a
 * timeout …) renders its own literal control as `children`; this wraps it with
 * the "{x}" menu of the action's number variables, and while the field is
 * bound shows the variable chip in the control's place, with a way to unbind.
 *
 * The menu exists only where variables are declared: the action editor
 * provides them through `NumberVariablesProvider`. Everywhere else (an
 * automation, a scheduler, a notification rule) the save refuses a bound
 * number, so nothing is offered there.
 */

import { isNumericVarRef, type NumericInput } from '@dominevo/types'
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  SelectedChip,
} from '@dominevo/ui-library'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScopeVariable } from './ArgField'

const NO_VARIABLES: readonly ScopeVariable[] = []
const NumberVariablesContext = createContext<readonly ScopeVariable[]>(NO_VARIABLES)

export interface NumberVariablesProviderProps {
  /** The action's declared NUMBER variables. */
  readonly variables: readonly ScopeVariable[]
  readonly children: ReactNode
}

export function NumberVariablesProvider({ variables, children }: NumberVariablesProviderProps) {
  return (
    <NumberVariablesContext.Provider value={variables}>{children}</NumberVariablesContext.Provider>
  )
}

/** The number variables a numeric field may bind to; empty outside the action editor. */
export function useNumberVariables(): readonly ScopeVariable[] {
  return useContext(NumberVariablesContext)
}

/** The literal a field edits: the number itself, or `undefined` while it is bound or absent. */
export function literalOf(value: NumericInput | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined
}

/** The variable a field is bound to, or null. */
export function boundNameOf(value: NumericInput | undefined): string | null {
  return value !== undefined && isNumericVarRef(value) ? value.$var : null
}

export interface NumericBindFieldProps {
  /** What the field is called, for the menu's accessible name. */
  readonly label: string
  readonly value: NumericInput | undefined
  /** The field's new value: `{ $var }` when bound, `fallback` when unbound. */
  readonly onChange: (next: NumericInput) => void
  /** The literal the field returns to when the variable is removed. */
  readonly fallback: number
  /** The literal control, shown while the field is not bound. */
  readonly children: ReactNode
  readonly testId?: string
}

export function NumericBindField({
  label,
  value,
  onChange,
  fallback,
  children,
  testId,
}: NumericBindFieldProps) {
  const { t } = useTranslation()
  const variables = useNumberVariables()
  const bound = boundNameOf(value)
  return (
    <span className="inline-flex items-center gap-1" data-testid={testId}>
      {bound === null ? (
        children
      ) : (
        <SelectedChip label={bound} onRemove={() => onChange(fallback)} />
      )}
      {bound === null && variables.length > 0 && (
        <Dropdown>
          <DropdownTrigger
            aria-label={t('flow.numeric.useVariable', 'Use a variable for {{label}}', { label })}
            className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-xs text-foreground hover:bg-surface-hover"
          >
            {'{x}'}
          </DropdownTrigger>
          <DropdownContent>
            {variables.map((v) => (
              <DropdownItem key={v.name} onClick={() => onChange({ $var: v.name })}>
                {`${v.name}  ·  ${v.hint}`}
              </DropdownItem>
            ))}
          </DropdownContent>
        </Dropdown>
      )}
    </span>
  )
}
