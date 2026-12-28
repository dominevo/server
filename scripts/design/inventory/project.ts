/** The source files as syntax trees, and which file an import or an exported name is in. */
import path from 'node:path'
import ts from 'typescript'

/** The disk, or the few files of a spec. Paths are from the root of the repository. */
export interface SourceHost {
  read(file: string): string | null
}

/** Something a name can stand for: a function, a component, the value of a constant. */
export interface Declared {
  readonly file: string
  readonly name: string
  readonly node: ts.Node
}

/** Packages whose source is read when they are imported by name. Every other package is outside. */
export type PackageEntries = Readonly<Record<string, string>>

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'] as const

export class SourceProject {
  private readonly parsed = new Map<string, ts.SourceFile | null>()
  private readonly found = new Map<string, Declared | null>()

  constructor(
    private readonly host: SourceHost,
    private readonly packages: PackageEntries = {},
  ) {}

  file(file: string): ts.SourceFile | null {
    const known = this.parsed.get(file)
    if (known !== undefined) return known
    const text = /\.tsx?$/.test(file) ? this.host.read(file) : null
    const source =
      text === null
        ? null
        : ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file))
    this.parsed.set(file, source)
    return source
  }

  /** The file a module specifier means, or `null` for a package that is not read. */
  resolve(from: string, specifier: string): string | null {
    if (!specifier.startsWith('.')) return this.packages[specifier] ?? null
    const base = path.posix.join(path.posix.dirname(from), specifier).replace(/\.jsx?$/, '')
    return EXTENSIONS.map((end) => base + end).find((file) => this.file(file) !== null) ?? null
  }

  /** What `name` is in the file, through re-exports and imports. */
  lookup(file: string, name: string): Declared | null {
    const key = `${file}|${name}`
    const known = this.found.get(key)
    if (known !== undefined) return known
    // Before the search: two barrels that export each other would go round for ever.
    this.found.set(key, null)
    const declared = this.search(file, name)
    this.found.set(key, declared)
    return declared
  }

  private search(file: string, name: string): Declared | null {
    const source = this.file(file)
    if (source === null) return null
    for (const statement of source.statements) {
      const here = this.inStatement(source, file, statement, name)
      if (here !== null) return here
    }
    for (const statement of source.statements) {
      if (!ts.isExportDeclaration(statement) || statement.exportClause !== undefined) continue
      const target = this.moduleOf(file, statement.moduleSpecifier)
      const there = target === null ? null : this.lookup(target, name)
      if (there !== null) return there
    }
    return null
  }

  private inStatement(
    source: ts.SourceFile,
    file: string,
    statement: ts.Statement,
    name: string,
  ): Declared | null {
    if (ts.isExportAssignment(statement) && name === 'default') {
      return ts.isIdentifier(statement.expression)
        ? this.lookup(file, statement.expression.text)
        : { file, name, node: statement.expression }
    }
    if (ts.isExportDeclaration(statement)) return this.reExported(file, statement, name)
    if (ts.isImportDeclaration(statement)) return this.imported(file, statement, name)
    const node = declarationIn(statement, name)
    return node === null ? null : { file: source.fileName, name, node }
  }

  private reExported(file: string, statement: ts.ExportDeclaration, name: string): Declared | null {
    const clause = statement.exportClause
    if (clause === undefined || !ts.isNamedExports(clause)) return null
    const one = clause.elements.find((element) => element.name.text === name)
    if (one === undefined) return null
    const original = (one.propertyName ?? one.name).text
    if (statement.moduleSpecifier === undefined) {
      return original === name ? null : this.lookup(file, original)
    }
    const target = this.moduleOf(file, statement.moduleSpecifier)
    return target === null ? null : this.lookup(target, original)
  }

  private imported(file: string, statement: ts.ImportDeclaration, name: string): Declared | null {
    const original = importedName(statement, name)
    const target = original === null ? null : this.moduleOf(file, statement.moduleSpecifier)
    return original === null || target === null ? null : this.lookup(target, original)
  }

  private moduleOf(file: string, specifier: ts.Expression | undefined): string | null {
    return specifier !== undefined && ts.isStringLiteral(specifier)
      ? this.resolve(file, specifier.text)
      : null
  }
}

const scriptKind = (file: string): ts.ScriptKind =>
  file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS

/** The name the other module exports it by, when this import brings `name`. */
export function importedName(statement: ts.ImportDeclaration, name: string): string | null {
  const clause = statement.importClause
  if (clause === undefined || clause.isTypeOnly) return null
  if (clause.name?.text === name) return 'default'
  const named = clause.namedBindings
  if (named === undefined || !ts.isNamedImports(named)) return null
  const one = named.elements.find((element) => element.name.text === name && !element.isTypeOnly)
  return one === undefined ? null : (one.propertyName ?? one.name).text
}

const isDefault = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some((one) => one.kind === ts.SyntaxKind.DefaultKeyword)

/** The node `name` stands for when this statement declares it. */
export function declarationIn(statement: ts.Statement, name: string): ts.Node | null {
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
    const matches = statement.name?.text === name || (name === 'default' && isDefault(statement))
    return matches ? statement : null
  }
  if (!ts.isVariableStatement(statement)) return null
  for (const one of statement.declarationList.declarations) {
    if (bindsName(one.name, name)) return one.initializer ?? null
  }
  return null
}

/** `const { mutate: save } = …` binds `save`. */
export function bindsName(binding: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name
  return binding.elements.some(
    (element) => ts.isBindingElement(element) && bindsName(element.name, name),
  )
}
