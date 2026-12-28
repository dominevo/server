/** Components that no page, dialog or widget leads to: dead, or reached in a way the generator does not see. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { placeOf, type UnknownFact } from './surfaces.js'
import { isElement, someInside } from './syntax.js'

const isExported = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some((one) => one.kind === ts.SyntaxKind.ExportKeyword)

const nameOf = (statement: ts.Statement): string | null => {
  if (ts.isFunctionDeclaration(statement)) return statement.name?.text ?? null
  const [first] = ts.isVariableStatement(statement) ? statement.declarationList.declarations : []
  return first !== undefined && ts.isIdentifier(first.name) ? first.name.text : null
}

export function unreached(
  project: SourceProject,
  files: readonly string[],
  wasRead: (file: string) => boolean,
): readonly UnknownFact[] {
  return files
    .filter((file) => !wasRead(file))
    .flatMap((file) => {
      const statement = project
        .file(file)
        ?.statements.find((one) => isExported(one) && someInside(one, isElement))
      const owner = statement === undefined ? null : nameOf(statement)
      if (statement === undefined || owner === null) return []
      const what = 'a component no page leads to'
      return [{ owner, what, where: placeOf(statement), surface: null }]
    })
}
