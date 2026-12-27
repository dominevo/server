/** The icon the vocabulary of a capability gives the command that brings a field to a value. */
import { CAP_VOCABULARY_BY_NAME } from '@dominevo/types'

export function commandIcons(field: string, caps?: readonly string[]): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(CAP_VOCABULARY_BY_NAME)
      .filter(([name]) => caps === undefined || caps.includes(name))
      .flatMap(([, cap]) => cap?.actions ?? [])
      .flatMap(({ effect, icon }): readonly (readonly [string, string])[] =>
        effect?.field === field && 'value' in effect && icon !== undefined
          ? [[String(effect.value), icon]]
          : [],
      ),
  )
}
