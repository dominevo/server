/**
 * The editor's catalogs as the nested objects the viewer's JSON locales were, so the copied specs that walk a
 * dotted key keep their shape. Built from the flat `EDITOR_*` maps the app ships.
 */
import { EDITOR_EN } from '../../i18n/editor-strings-en.js'
import { EDITOR_IT } from '../../i18n/editor-strings-it.js'

type Tree = { [key: string]: string | Tree }

function nest(flat: Readonly<Record<string, string>>): Tree {
  const root: Tree = {}
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.')
    let node = root
    for (const part of parts.slice(0, -1)) {
      const next = node[part]
      if (typeof next === 'object') node = next
      else {
        const created: Tree = {}
        node[part] = created
        node = created
      }
    }
    const last = parts[parts.length - 1] ?? key
    if (typeof node[last] !== 'object') node[last] = value
  }
  return root
}

export const enLocale = nest(EDITOR_EN)
export const itLocale = nest(EDITOR_IT)
