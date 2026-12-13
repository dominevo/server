/**
 * Figma plugin shell: imports `docs/design/figma-tokens.json` (bundled in at
 * build) as Variables, text styles and effect styles. Everything is looked up
 * by name first, so running it again updates in place and never duplicates.
 * The mapping decisions live in `mapping.ts`; this file only calls the API.
 */
import tokens from '../../docs/design/figma-tokens.json'
import {
  COLLECTIONS,
  effectStyleDefs,
  MODES,
  isTokenDocument,
  textStyleDefs,
  variableDefs,
  type TokenDocument,
  type VariableDef,
  type VariableValue,
} from './mapping'

// The subset of the Figma plugin API used here, so the build needs no typings package.
interface FigmaMode {
  modeId: string
  name: string
}
interface FigmaVariable {
  id: string
  name: string
  setValueForMode(modeId: string, value: unknown): void
}
interface FigmaCollection {
  id: string
  name: string
  modes: FigmaMode[]
  variableIds: string[]
  renameMode(modeId: string, name: string): void
  addMode(name: string): string
}
interface FigmaStyle {
  name: string
}
interface FigmaTextStyle extends FigmaStyle {
  fontName: unknown
  fontSize: number
  lineHeight: unknown
}
interface FigmaEffectStyle extends FigmaStyle {
  effects: unknown
}
interface FigmaApi {
  variables: {
    getLocalVariableCollectionsAsync(): Promise<FigmaCollection[]>
    getLocalVariablesAsync(): Promise<FigmaVariable[]>
    createVariableCollection(name: string): FigmaCollection
    createVariable(name: string, collection: FigmaCollection, type: string): FigmaVariable
    createVariableAlias(variable: FigmaVariable): unknown
  }
  getLocalTextStylesAsync(): Promise<FigmaTextStyle[]>
  getLocalEffectStylesAsync(): Promise<FigmaEffectStyle[]>
  createTextStyle(): FigmaTextStyle
  createEffectStyle(): FigmaEffectStyle
  loadFontAsync(font: { family: string; style: string }): Promise<void>
  closePlugin(message: string): void
}
declare const figma: FigmaApi

const FONT = { family: 'Inter', style: 'Regular' }
const imported: unknown = tokens
if (!isTokenDocument(imported))
  throw new Error('figma-tokens.json is not a token document; run npm run ui:tokens:figma')
const doc: TokenDocument = imported

async function ensureCollection(name: string): Promise<FigmaCollection> {
  const existing = (await figma.variables.getLocalVariableCollectionsAsync()).find(
    (c) => c.name === name,
  )
  const collection = existing ?? figma.variables.createVariableCollection(name)
  const [first] = collection.modes
  if (first && first.name !== MODES[0]) collection.renameMode(first.modeId, MODES[0])
  if (!collection.modes.some((m) => m.name === MODES[1])) collection.addMode(MODES[1])
  return collection
}

function modeId(collection: FigmaCollection, name: string): string {
  const mode = collection.modes.find((m) => m.name === name)
  if (!mode) throw new Error(`collection ${collection.name} has no ${name} mode`)
  return mode.modeId
}

function plain(
  value: VariableValue,
  resolve: (c: string, n: string) => FigmaVariable | undefined,
): unknown {
  if (value.kind !== 'alias') return value.value
  const target = resolve(value.value.collection, value.value.name)
  return target ? figma.variables.createVariableAlias(target) : null
}

async function importVariables(defs: readonly VariableDef[]): Promise<number> {
  const collections = new Map<string, FigmaCollection>()
  for (const name of COLLECTIONS) collections.set(name, await ensureCollection(name))
  const all = await figma.variables.getLocalVariablesAsync()
  const byKey = new Map<string, FigmaVariable>()
  for (const [name, collection] of collections) {
    for (const v of all)
      if (collection.variableIds.includes(v.id)) byKey.set(`${name}:${v.name}`, v)
  }
  for (const def of defs) {
    const collection = collections.get(def.collection)
    if (!collection) continue
    const key = `${def.collection}:${def.name}`
    if (!byKey.has(key))
      byKey.set(key, figma.variables.createVariable(def.name, collection, def.resolvedType))
  }
  const resolve = (c: string, n: string): FigmaVariable | undefined => byKey.get(`${c}:${n}`)
  for (const def of defs) {
    const collection = collections.get(def.collection)
    const variable = byKey.get(`${def.collection}:${def.name}`)
    if (!collection || !variable) continue
    for (const mode of MODES)
      variable.setValueForMode(modeId(collection, mode), plain(def.values[mode], resolve))
  }
  return defs.length
}

async function importTextStyles(): Promise<number> {
  const defs = textStyleDefs(doc)
  if (defs.length === 0) return 0
  await figma.loadFontAsync(FONT)
  const existing = await figma.getLocalTextStylesAsync()
  for (const def of defs) {
    const style = existing.find((s) => s.name === def.name) ?? figma.createTextStyle()
    style.name = def.name
    style.fontName = FONT
    style.fontSize = def.fontSize
    if (def.lineHeight !== null) style.lineHeight = { unit: 'PIXELS', value: def.lineHeight }
  }
  return defs.length
}

async function importEffectStyles(): Promise<number> {
  const defs = effectStyleDefs(doc)
  const existing = await figma.getLocalEffectStylesAsync()
  for (const def of defs) {
    const style = existing.find((s) => s.name === def.name) ?? figma.createEffectStyle()
    style.name = def.name
    style.effects = def.shadows.map((s) => ({
      type: 'DROP_SHADOW',
      color: s.color,
      offset: { x: s.x, y: s.y },
      radius: s.blur,
      spread: s.spread,
      visible: true,
      blendMode: 'NORMAL',
    }))
  }
  return defs.length
}

async function main(): Promise<void> {
  const variables = await importVariables(variableDefs(doc))
  const text = await importTextStyles()
  const effects = await importEffectStyles()
  figma.closePlugin(
    `Dominevo tokens: ${variables} variables, ${text} text styles, ${effects} effect styles`,
  )
}

main().catch((err: unknown) => {
  figma.closePlugin(`Dominevo tokens failed: ${err instanceof Error ? err.message : String(err)}`)
})
