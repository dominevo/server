import { type Context, createContext, type JSX, useContext } from 'react'

/**
 * Operator text per field key, drawn under the field (a broken rule, a refused write). Provided by
 * `ConfigFormBuilder`'s `fieldErrors`; absent means nothing is drawn.
 */
export const FieldErrorsContext: Context<Readonly<Record<string, string>> | undefined> =
  createContext<Readonly<Record<string, string>> | undefined>(undefined)

export interface FormFieldErrorProps {
  readonly fieldKey: string | undefined
}

/**
 * What is wrong with one field, or nothing. The form's own field wrapper draws it; a control that
 * draws its label without that wrapper places it itself, else the refusal is shown nowhere.
 */
export function FormFieldError({ fieldKey }: FormFieldErrorProps): JSX.Element | null {
  const fieldErrors = useContext(FieldErrorsContext)
  const message = fieldKey !== undefined ? fieldErrors?.[fieldKey] : undefined
  if (message === undefined) return null
  return (
    <p role="alert" className="mt-0.5 break-words text-caption text-danger">
      {message}
    </p>
  )
}
