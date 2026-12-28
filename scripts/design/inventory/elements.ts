/** What one element of the interface is to a person: a dialog, a strip of tabs, a field, a table, a button. */
import ts from 'typescript'
import type { OwnDialog, Title } from './dialogs.js'
import { humanize } from './model.js'
import { addField, SEARCH_LABELS } from './objects.js'
import {
  BUTTON_LABELS,
  CONFIRM_TAGS,
  isFieldTag,
  isHeadingTag,
  isPress,
  isSectionTag,
  LABEL_ATTRIBUTES,
  liveTypeOf,
  partOf,
  ROUTES_TAG,
  SCHEMA_FORM_TAG,
  TAB_STRIPS,
} from './primitives.js'
import { meaningOf, textOf } from './scope.js'
import { newSurface, placeOf, type Surface } from './surfaces.js'
import {
  attributesOf,
  attributeValue,
  componentOf,
  type Element,
  isElement,
  ownerOf,
  someInside,
  tagOf,
  valueIn,
} from './syntax.js'
import { drawnStrip, isMap, tabsIn } from './tabs.js'
import type { Context, Walker } from './walker.js'
import type { Said } from './words.js'

export class ElementReader {
  private readonly opened = new Map<ts.Node, Surface>()
  private readonly parts = new Map<string, Surface>()

  constructor(private readonly walker: Walker) {}

  element(node: Element, context: Context): void {
    const tag = tagOf(node).getText()
    if (tag === ROUTES_TAG) return
    if (this.walker.dialogs.opens(node)) return this.dialog(node, context)
    if (tag in TAB_STRIPS) this.strip(node, TAB_STRIPS[tag] ?? 'tabs', context)
    if (tag === 'TabsTrigger') this.trigger(node, context)
    if (tag === 'TabsContent') return this.panel(node, context)
    if (tag === SCHEMA_FORM_TAG) this.schemaForm(node, context)
    const said = this.labelOf(node)
    const asking = CONFIRM_TAGS.has(tag)
    const title = isSectionTag(tag) ? this.titleOf(node) : null
    if (title !== null) context.surface.sections.add(title)
    if (isHeadingTag(tag) && said !== null && said.text !== context.surface.name) {
      context.surface.sections.add(said.text)
    }
    if (asking && said !== null) context.surface.controls.add(said.text)
    const own: Context = asking
      ? { ...context, question: this.titleOf(node) ?? '', label: said?.text ?? null, distance: 0 }
      : context
    const inside = this.written(node, tag, said, own)
    this.attributes(node, tag, said, own)
    if (ts.isJsxElement(node)) {
      const around = { ...own, inField: inside.inField }
      for (const child of node.children) this.walker.walk(child, around)
    }
    this.component(node, tag, inside)
  }

  /** Writes down a field or live content, and gives the context for what the component is made of. */
  private written(node: Element, tag: string, said: Said | null, context: Context): Context {
    const { surface } = context
    const live = liveTypeOf(tag)
    if (live !== null && !context.inLive) {
      const owner = ownerOf(node)
      const key = `${live}:${owner}`
      if (!surface.live.has(key)) surface.live.set(key, { type: live, owner, where: placeOf(node) })
    }
    const field = this.fieldOf(node, tag, said)
    if (field !== null && !context.inField) {
      addField(surface, field, node)
    }
    return {
      ...context,
      label: null,
      inLive: context.inLive || live !== null,
      inField: context.inField || field !== null,
    }
  }

  /** The label of a field; a row with nothing to fill in is not one. */
  private fieldOf(node: Element, tag: string, said: Said | null): string | null {
    if (tag === 'label') {
      const fills = someInside(node, (one) => isElement(one) && isFieldTag(tagOf(one).getText()))
      return fills ? (said?.text ?? null) : null
    }
    if (!isFieldTag(tag)) return null
    if (said !== null) return said.text
    // A field whose name only its caller knows is written down where it is used.
    const given = LABEL_ATTRIBUTES.some((name) => attributeValue(node, name) !== null)
    return given || ts.isJsxElement(node) ? null : `${humanize(tag)} (no label)`
  }

  private attributes(node: Element, tag: string, said: Said | null, context: Context): void {
    const presses = attributesOf(node).some(
      (one) => ts.isJsxAttribute(one) && isPress(one.name.getText()),
    )
    const leads = attributeValue(node, 'to') ?? attributeValue(node, 'href')
    if (said !== null && (presses || leads !== null) && !isFieldTag(tag)) {
      context.surface.controls.add(said.text)
    }
    const label = attributeValue(node, 'label')
    if (
      label !== null &&
      !presses &&
      leads === null &&
      !isFieldTag(tag) &&
      !CONFIRM_TAGS.has(tag)
    ) {
      const shown = this.walker.input.words.said(label)
      if (shown !== null) context.surface.shows.add(shown.text)
    }
    for (const name of BUTTON_LABELS) {
      const words = attributeValue(node, name)
      const button = words === null ? null : this.walker.input.words.said(words)
      if (button !== null) context.surface.controls.add(button.text)
    }
    for (const name of SEARCH_LABELS) {
      const search = attributeValue(node, name)
      const text = search === null ? null : this.walker.input.words.said(search)
      if (text !== null) addField(context.surface, text.text, node)
    }
    for (const attribute of attributesOf(node)) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        this.walker.walk(attribute.expression, context)
        continue
      }
      const value = valueIn(attribute)
      if (value === null) continue
      const name = attribute.name.getText()
      const pressed = said !== null && isPress(name)
      this.walker.walk(value, pressed ? { ...context, label: said.text, distance: 0 } : context)
    }
  }

  /** Into the component behind the tag. */
  private component(node: Element, tag: string, context: Context): void {
    const component = componentOf(node)
    // The question a confirmation asks is said on the action.
    if (component === null || CONFIRM_TAGS.has(tag)) return
    const meaning = meaningOf(this.walker.input.project, component)
    if (meaning.kind === 'nothing') {
      this.walker.unknown(node, `a component that is declared nowhere: <${tag}>`, context.surface)
      return
    }
    const part = this.partOf(tag, node, context)
    this.walker.follow(component, part === null ? context : { ...context, surface: part })
  }

  private partOf(tag: string, node: Element, context: Context): Surface | null {
    const spec = partOf(tag)
    if (spec === null) return null
    const known = this.parts.get(tag)
    const part =
      known ??
      newSurface({
        kind: 'part',
        key: tag,
        owner: tag,
        name: spec.name,
        where: this.declaredAt(node),
      })
    this.parts.set(tag, part)
    this.walker.surfaces.add(part)
    if (context.surface !== part) part.alsoIn.add(context.surface)
    return part
  }

  private declaredAt(node: Element): Surface['where'] {
    const component = componentOf(node)
    const meaning = component === null ? null : meaningOf(this.walker.input.project, component)
    return placeOf(meaning?.kind === 'declared' ? meaning.declared.node : node)
  }

  labelOf(node: Element): Said | null {
    const { words } = this.walker.input
    for (const name of LABEL_ATTRIBUTES) {
      const value = attributeValue(node, name)
      const said = value === null ? null : words.said(value)
      if (said !== null) return said
    }
    return ts.isJsxElement(node) ? words.inside(node) : null
  }

  private titleOf(node: Element): string | null {
    const title = attributeValue(node, 'title')
    return title === null ? null : (this.walker.input.words.said(title)?.text ?? null)
  }

  private dialog(node: Element, context: Context): void {
    const inside = this.enterDialog(node, this.walker.dialogs.titleOf(node), context)
    if (inside === null) return
    this.attributes(node, tagOf(node).getText(), null, inside)
    if (ts.isJsxElement(node)) for (const child of node.children) this.walker.walk(child, inside)
    this.component(node, tagOf(node).getText(), { ...inside, wrapped: true })
  }

  /** A component that draws one dialog or another, never two, is one dialog. */
  enterOwn({ element, others, title }: OwnDialog, context: Context): Context | null {
    const inside = this.enterDialog(element, title, context)
    if (inside !== null) for (const other of others) this.opened.set(other, inside.surface)
    return inside
  }

  /** The context inside a dialog; `null` when it was read before, for another opener. */
  enterDialog(node: Element, title: Title, context: Context): Context | null {
    const { surface } = context
    if (context.wrapped) return { ...context, wrapped: false }
    const known = this.opened.get(node)
    if (known === surface) return context
    if (known !== undefined) {
      if (known.parent !== surface) known.alsoIn.add(surface)
      return null
    }
    const owner = ownerOf(node)
    if (title.kind === 'none')
      this.walker.unknown(node, 'a dialog whose title cannot be read', surface)
    const said = title.kind === 'said' ? title.said : null
    const dialog = newSurface({
      kind: 'dialog',
      key: said?.key && !said.key.startsWith('common.') ? said.key : `@${owner}`,
      owner,
      name: said?.text ?? humanize(owner),
      where: placeOf(node),
      parent: surface,
    })
    this.opened.set(node, dialog)
    this.walker.surfaces.add(dialog)
    return {
      ...context,
      surface: dialog,
      label: null,
      distance: 0,
      question: null,
      inField: false,
      inLive: false,
      wrapped: false,
    }
  }

  private strip(node: Element, attribute: string, context: Context): void {
    const { project, words } = this.walker.input
    const made = attributeValue(node, attribute)
    const tabs = made === null ? [] : tabsIn(project, words, made)
    // Tabs the component is given are read where they are written.
    const given = made !== null && words.isGiven(made)
    if (tabs.length === 0 && !given) {
      this.walker.unknown(node, 'a strip of tabs whose tabs cannot be read', context.surface)
    }
    for (const { id, said, shownWhen, node: at } of tabs) {
      if (id === null) {
        this.walker.unknown(at, 'a tab made at run time', context.surface)
        continue
      }
      this.tab(id, said, at, context.surface, shownWhen)
    }
  }

  tab(
    id: string,
    said: Said | null,
    at: ts.Node,
    parent: Surface,
    shownWhen: readonly string[] = [],
  ): Surface {
    const known = parent.tabs.get(id)
    if (known !== undefined) return known
    const tab = newSurface({
      kind: 'tab',
      key: `${parent.key}#${id}`,
      owner: ownerOf(at),
      name: said?.text ?? humanize(id),
      where: placeOf(at),
      parent,
      shownWhen,
    })
    parent.tabs.set(id, tab)
    this.walker.surfaces.add(tab)
    return tab
  }

  private trigger(node: Element, context: Context): void {
    const value = attributeValue(node, 'value')
    const id = value === null ? null : textOf(this.walker.input.project, value)
    if (id !== null) this.tab(id, this.labelOf(node), node, context.surface)
    else if (value !== null) this.mappedTriggers(node, value, context)
  }

  /** `tabs.map((tab) => <TabsTrigger value={tab.id}>…)`: the tabs are where `tabs` is made. */
  private mappedTriggers(node: Element, value: ts.Expression, context: Context): void {
    let at: ts.Node = node
    while (!ts.isSourceFile(at) && !isMap(at)) at = at.parent
    this.mapped(isMap(at) ? at.expression.expression : null, value, context)
  }

  /** `tabs.map(…)` in which each one is compared with the chosen one. */
  drawn(node: ts.CallExpression, context: Context): void {
    const list = drawnStrip(node)
    if (list !== null) this.mapped(list, node, context)
  }

  private mapped(list: ts.Expression | null, node: ts.Node, context: Context): void {
    const { project, words } = this.walker.input
    const tabs = list === null ? [] : tabsIn(project, words, list)
    const readable = tabs.filter(({ id }) => id !== null)
    const given = list !== null && words.isGiven(list)
    if (readable.length < Math.max(tabs.length, 1) && !given) {
      this.walker.unknown(node, 'tabs made at run time', context.surface)
    }
    for (const { id, said, node: made, shownWhen } of readable) {
      if (id === null) continue
      this.tab(id, said, made, context.surface, shownWhen)
    }
  }

  private panel(node: Element, context: Context): void {
    const value = attributeValue(node, 'value')
    const id = value === null ? null : textOf(this.walker.input.project, value)
    if (!ts.isJsxElement(node)) return
    for (const child of node.children) {
      if (id === null) this.walker.walk(child, context)
      else this.walker.later(child, context, id)
    }
  }

  private schemaForm(node: Element, context: Context): void {
    const owner = ownerOf(node)
    const { forms } = context.surface
    const form = forms.get(owner) ?? { owner, where: placeOf(node), sources: new Set<string>() }
    forms.set(owner, form)
    const schema = attributeValue(node, 'schema')
    if (schema !== null) this.walker.walk(schema, { ...context, sources: form.sources })
  }
}
