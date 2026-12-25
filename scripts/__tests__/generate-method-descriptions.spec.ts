/**
 * `generate-method-descriptions.ts`: a cap method's description is the first
 * JSDoc paragraph above its property, as plain text.
 */
import { describe, expect, it } from 'vitest'
import {
  decisionIdProblems,
  firstParagraph,
  jsdocByMethod,
  plainLinks,
} from '../generate-method-descriptions.ts'

const SOURCE = `
export const demoCapability = {
  name: 'demo-cap',
  methods: {
    /**
     * Lists the \`widgets\` the hub knows,
     * newest first.
     *
     * Second paragraph is not carried.
     * @deprecated nope
     */
    list: method(a, b),
    // a line comment is not a description
    plain: method(a, b),
    /**
     * Reads one, like {@link list}; see {@link
     * WidgetSchema | the widget}.
     */
    read: method(a, b),
    /** Wipes one widget. */
    'wipe-one': method(a, b),
  },
}
`

describe('jsdocByMethod', () => {
  const byCap = jsdocByMethod(SOURCE, 'demo.cap.ts')
  it('takes the first paragraph, plain, on one line', () => {
    expect(byCap.get('demo-cap')?.get('list')).toBe(
      'Lists the widgets the hub knows, newest first.',
    )
    expect(byCap.get('demo-cap')?.get('wipe-one')).toBe('Wipes one widget.')
  })
  it('leaves a method without a JSDoc out', () => {
    expect(byCap.get('demo-cap')?.has('plain')).toBe(false)
  })
  it('firstParagraph of blank text is null', () => {
    expect(firstParagraph('  \n\n ')).toBeNull()
  })
})

describe('a description is read outside this repository', () => {
  it('a link in a comment is plain text, also one that wraps', () => {
    expect(jsdocByMethod(SOURCE, 'demo.cap.ts').get('demo-cap')?.get('read')).toBe(
      'Reads one, like list; see the widget.',
    )
  })

  it.each([
    ['See {@link getThing}.', 'See getThing.'],
    ['See {@link Shape.field | the field} now', 'See the field now'],
    ['See {@linkcode Shape the shape}', 'See the shape'],
    ['no link { at } all', 'no link { at } all'],
  ])('%s', (from, to) => {
    expect(plainLinks(from)).toBe(to)
  })

  it('one that cites a decision is refused, naming the method and the id', () => {
    const problems = decisionIdProblems([
      ['demo.fine', 'Lists the widgets of a DS1 bus and an SD10 card.'],
      ['demo.list', 'Lists the widgets (D1210).'],
      ['demo.read', 'Reads one, see ADR-0042.'],
    ])
    expect(problems).toEqual([
      expect.stringMatching(/^demo\.list: .*D1210/),
      expect.stringMatching(/^demo\.read: .*ADR-0042/),
    ])
  })
})
