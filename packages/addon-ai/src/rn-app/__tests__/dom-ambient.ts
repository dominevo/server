/** What the specs read of a DOM node: the package has no DOM types (`host-modules-ambient.ts` says why). */
interface Element {
  readonly textContent: string | null
  readonly innerHTML: string
  /** Of a field. */
  readonly value?: string
  getAttribute(name: string): string | null
  closest(selector: string): Element | null
  querySelector(selector: string): Element | null
  querySelectorAll(selector: string): Iterable<Element> & { readonly length: number }
  readonly children: Iterable<Element>
  compareDocumentPosition(other: Element): number
}
