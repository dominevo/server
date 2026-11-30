/**
 * The admin UI's binding of the Customize kind spec (D1098). The kinds, pieces,
 * gaps and spec shapes live in `@dominevo/types`; this file only names what a
 * piece of THIS client points at: a table component, a hook, a function.
 */
import {
  type CustomizeImplTypes,
  type CustomizeKindSpec as TypesKindSpec,
  type CustomizeRegistry as TypesRegistry,
} from '@dominevo/types'
import type { ReactNode } from 'react'

export {
  CUSTOMIZE_KINDS,
  CUSTOMIZE_PIECES,
  type CustomizeGapPhase,
  type CustomizeKind,
  type CustomizePiece,
  type DeclaredGap,
  type PieceGap,
} from '@dominevo/types'

/** A table component of any props: a row, a dialog, a cell set, a switch. */
export type CustomizeComponent = (props: never) => ReactNode

/** A hook or function of any arguments: the remove confirm, a stamp plan. */
export type CustomizeFunction = (...args: never[]) => unknown

export interface AdminCustomizeImpls extends CustomizeImplTypes {
  readonly component: CustomizeComponent
  readonly confirm: CustomizeFunction
  readonly control: CustomizeComponent
  readonly linkedView: CustomizeComponent
  readonly stampPlan: CustomizeFunction
}

export type CustomizeKindSpec = TypesKindSpec<AdminCustomizeImpls>
export type CustomizeRegistry = TypesRegistry<AdminCustomizeImpls>

export {
  customizeGapsOf as gapsOf,
  customizeImplsOf as implsOf,
  customizeReasonsOf as reasonsOf,
} from '@dominevo/types'
