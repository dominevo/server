/**
 * The English of the hero texts (D1112), read from the code that authors them.
 *
 * A hero contribution names its text where it builds it:
 * `heroPhrase('climate.climate.swingVertical', 'Swing vertical')`. The `vocab`
 * catalog's `en.json` is generated, so its hero entries come from these calls:
 * the key (without the `vocab:` namespace) and the English literal. A call whose
 * key or English is not a literal cannot be catalogued and is refused by name.
 * Pure over the file contents — the generator and its spec share it.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import ts from 'typescript'

/** Catalog key of a hero phrase: `hero.<identity>`. */
const KEY_PREFIX = 'hero.'
/** The text that is the same in every language: `{value}` filled by the caller. */
const VALUE_KEY = `${KEY_PREFIX}value`
const VALUE_ENGLISH = '{value}'

export interface HeroEnglish {
  /** `hero.<identity>` to English. */
  readonly english: Readonly<Record<string, string>>
  /** Calls whose key or English is not a literal: `file:line`. */
  readonly refused: readonly string[]
}

function literalText(node: ts.Expression | undefined): string | null {
  if (node === undefined) return null
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null
}

/** The English of every `heroPhrase(key, en, …)` call in one source text. */
export function heroEnglishOf(fileName: string, source: string): HeroEnglish {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const english: Record<string, string> = {}
  const refused: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'heroPhrase'
    ) {
      const key = literalText(node.arguments[0])
      const en = literalText(node.arguments[1])
      if (key === null || en === null) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
        refused.push(`${fileName}:${line}`)
      } else {
        const full = `${KEY_PREFIX}${key}`
        const prev = english[full]
        if (prev !== undefined && prev !== en) {
          refused.push(`${fileName}: ${full} is written twice with different English`)
        }
        english[full] = en
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { english, refused }
}

/** Every hero phrase of the hero directory, plus the language-neutral `hero.value`. */
export function heroEnglishOfDir(dir: string): HeroEnglish {
  const english: Record<string, string> = { [VALUE_KEY]: VALUE_ENGLISH }
  const refused: string[] = []
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .sort()
  for (const f of files) {
    const one = heroEnglishOf(f, fs.readFileSync(path.join(dir, f), 'utf8'))
    for (const [key, en] of Object.entries(one.english)) {
      const prev = english[key]
      if (prev !== undefined && prev !== en)
        refused.push(`${f}: ${key} is written twice with different English`)
      english[key] = en
    }
    refused.push(...one.refused)
  }
  return { english, refused }
}
