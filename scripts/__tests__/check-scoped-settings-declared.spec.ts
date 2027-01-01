import { describe, expect, it } from 'vitest'
import {
  appFlagsIn,
  capsOfManifest,
  findAppFlagFindings,
  findScopedSettingsFindings,
  readRepositorySources,
  type ScopedSource,
} from '../check-scoped-settings-declared'

const MANIFEST = new Map([['packages/addon-x', new Set(['detector', 'recorder'])]])
const file = (content: string): ScopedSource[] => [
  { rel: 'packages/addon-x/src/x.addon.ts', content },
]
const messages = (content: string): string[] =>
  findScopedSettingsFindings(file(content), MANIFEST).map((f) => f.message)

const GOOD = `
class X extends BaseAddon {
  protected override scopedSettingsCapabilities() {
    return ['detector', 'recorder']
  }
  protected override async clusterSettingsSchema(cap: string) {
    if (cap === 'detector') return { sections: [{ id: 'a', title: 'A', fields: [{ type: 'text', key: 'threshold', label: 'T' }] }] }
    return null
  }
  protected override async nodeSettingsSchema(cap: string) {
    switch (cap) {
      case 'detector':
        return { sections: [{ id: 'n', title: 'N', fields: [{ type: 'text', key: 'backend', label: 'B' }] }] }
      default:
        return null
    }
  }
  protected override async deviceDefaultsSchema(cap: string) {
    return cap === 'recorder' ? DEFAULTS : null
  }
}
const DEFAULTS = { sections: [{ id: 'd', title: 'D', fields: [{ type: 'number', key: 'retention', label: 'R' }] }] }
`

describe('check-scoped-settings-declared', () => {
  it('flags a hook cap that scopedSettingsCapabilities() does not name', () => {
    const bad = GOOD.replace("return ['detector', 'recorder']", "return ['detector']")
    expect(messages(bad).join('\n')).toContain('does not name capability "recorder"')
    const none = GOOD.replace(/protected override scopedSettingsCapabilities\(\) \{[^}]*\}/, '')
    expect(messages(none).join('\n')).toContain('does not name capability "detector"')
  })

  it('accepts disjoint scopes over provided capabilities, including a same-file helper', () => {
    expect(messages(GOOD)).toEqual([])
  })

  it('refuses a schema that names a capability the manifest does not provide', () => {
    const bad = GOOD.replace("cap === 'detector'", "cap === 'ghost'")
    expect(messages(bad).join('\n')).toMatch(
      /capability "ghost", which no manifest of packages\/addon-x provides/,
    )
  })

  it('refuses one key declared in two scopes of the same addon', () => {
    const bad = GOOD.replace("key: 'backend'", "key: 'threshold'")
    expect(messages(bad).join('\n')).toMatch(
      /"threshold" is declared in more than one scope \(cluster, node\)/,
    )
  })

  it('refuses a key that contains @', () => {
    const bad = GOOD.replace("key: 'retention'", "key: 'retention@hub'")
    expect(messages(bad).join('\n')).toMatch(/"retention@hub" contains "@"/)
  })

  it('refuses a hook that names no capability, and skips one that only returns null', () => {
    const noCap = `class X { protected async clusterSettingsSchema(cap: string) { return { sections: [{ id: 'a', title: 'A', fields: [{ type: 'text', key: 'k', label: 'K' }] }] } } }`
    expect(messages(noCap).join('\n')).toMatch(/names no capability/)
    const base = `class B { protected async clusterSettingsSchema(_cap: string): Promise<ConfigUISchema | null> {\n return null\n } }`
    expect(messages(base)).toEqual([])
  })

  it('does not take a comment that mentions a hook as a declaration', () => {
    expect(
      messages(
        '/** see `clusterSettingsSchema(cap)` and nodeSettingsSchema(cap) { x } */\nconst a = 1\n',
      ),
    ).toEqual([])
  })

  it('reads the capability names a package manifest declares', () => {
    const caps = capsOfManifest({
      dominevo: {
        addons: [{ capabilities: [{ name: 'a' }, 'b'] }, { capabilities: [{ name: 'c' }] }],
      },
    })
    expect([...caps].toSorted()).toEqual(['a', 'b', 'c'])
  })

  const PERSON = `
  protected override async personSettingsSchema(cap: string) {
    if (cap === 'detector') return { sections: [{ id: 'p', title: 'P', app: 'watch', fields: [{ type: 'boolean', key: 'sound', label: 'S' }] }] }
    return null
  }
}
const DEFAULTS`
  const withPerson = (content: string): string => content.replace('}\nconst DEFAULTS', PERSON)

  it('accepts a person schema with keys of its own', () => {
    expect(messages(withPerson(GOOD))).toEqual([])
  })

  it('refuses a person key another scope of the addon declares', () => {
    const bad = withPerson(GOOD).replace("key: 'sound'", "key: 'threshold'")
    expect(messages(bad).join('\n')).toMatch(
      /"threshold" is declared in more than one scope \(cluster, person\)/,
    )
  })

  it('refuses a password field in a person schema, and only there', () => {
    const bad = withPerson(GOOD).replace(
      "type: 'boolean', key: 'sound'",
      "type: 'password', key: 'sound'",
    )
    expect(messages(bad).join('\n')).toMatch(/person settings schema declares a password field/)
    const home = GOOD.replace(
      "type: 'text', key: 'threshold'",
      "type: 'password', key: 'threshold'",
    )
    expect(messages(home)).toEqual([])
  })
})

describe('check-scoped-settings-declared — a section app', () => {
  const APPS: ScopedSource = {
    rel: 'packages/addon-x/src/app-source.ts',
    content: `
import type { AppDeclaration } from '@dominevo/types'
export const WATCH_APP_ID = 'watch'
export function apps(): readonly AppDeclaration[] {
  return [{ id: WATCH_APP_ID, order: 1 }, { id: 'second', order: 2 }]
}
`,
  }
  const schema = (app: string, rel = 'packages/addon-x/src/schema.ts'): ScopedSource => ({
    rel,
    content: `
import type { ConfigUISchema } from '@dominevo/types'
export function build(): ConfigUISchema {
  return {
    sections: [
      {
        id: 's',
        title: 'S',
        app: ${app},
        fields: [],
      },
    ],
  }
}
`,
  })
  const found = (files: readonly ScopedSource[]): string[] =>
    findAppFlagFindings(files).map((f) => f.message)

  it('accepts an app the same package declares, as a literal or as a const of the package', () => {
    expect(found([APPS, schema("'second'")])).toEqual([])
    expect(found([APPS, schema('WATCH_APP_ID')])).toEqual([])
    expect(appFlagsIn([APPS, schema('WATCH_APP_ID')])).toEqual([
      { file: 'packages/addon-x/src/schema.ts', app: 'watch', written: 'WATCH_APP_ID' },
    ])
  })

  it('refuses an app no declaration of the package names', () => {
    expect(found([APPS, schema("'ghost'")]).join('\n')).toMatch(
      /section app "ghost" is not an app this package declares \(declared: \[watch, second\]\)/,
    )
  })

  it("refuses another package's app", () => {
    const other = schema("'watch'", 'packages/addon-y/src/schema.ts')
    expect(found([APPS, other]).join('\n')).toMatch(
      /section app "watch" is not an app this package declares/,
    )
  })

  it('refuses an app that cannot be read', () => {
    expect(found([APPS, schema('someCall')]).join('\n')).toMatch(
      /section app "someCall" is not a string literal nor a string const/,
    )
  })

  it('leaves a table of section keys alone: `app: true` names no app', () => {
    expect(appFlagsIn([APPS, schema('true')])).toEqual([])
    expect(found([APPS, schema('true')])).toEqual([])
  })

  it('leaves an `app:` alone in a file that builds no settings schema', () => {
    const unrelated: ScopedSource = {
      rel: 'packages/addon-x/src/server.ts',
      content: "export const config = {\n  app: 'ghost',\n}\n",
    }
    expect(found([APPS, unrelated])).toEqual([])
  })

  /**
   * Every section of the repository that an app draws. A new one is a reviewed line here: a
   * section reaches a person's app only by being added to this list.
   */
  it('lists every section app of the repository', () => {
    const flags = appFlagsIn(readRepositorySources().sources)
    expect(flags.map((flag) => `${flag.file} -> ${String(flag.app)}`).toSorted()).toEqual([
      'packages/addon-ai/src/addon.ts -> chat',
      'packages/addon-post-analysis/src/pipeline-analytics/camera-pictures-schema.ts -> notifications',
    ])
    expect(findAppFlagFindings(readRepositorySources().sources)).toEqual([])
  })
})
