/** What the specs read of a DOM node: the package has no DOM types (`host-modules-ambient.ts` says why). */
interface Element {
  readonly textContent: string | null
  getAttribute(name: string): string | null
  closest(selector: string): Element | null
  querySelector(selector: string): Element | null
  readonly children: Iterable<Element>
  compareDocumentPosition(other: Element): number
}
