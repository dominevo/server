/**
 * The closed list of Customize kinds and the shape every kind must fill (D1098).
 *
 * A kind exists only as an entry of the registry (admin-ui `customize-registry.ts`),
 * and its spec REQUIRES every piece: storage with an explicit discriminant, the
 * owner side (row, dialog, remove, enabled switch), the linked side ("Used by")
 * and the concurrency stamp. A piece a kind does not need says why
 * (`NotNeeded` / `NotTogglable`); a piece it lacks today is a typed gap naming
 * the piece and the phase that removes it, and the coverage guard
 * (`check-customize-coverage`) refuses any gap.
 *
 * This package knows no UI. The implementation each piece points at (a React
 * component, a hook, a function) is a type PARAMETER, {@link CustomizeImplTypes},
 * that the admin UI fills with its own named types — nothing here is opaque.
 */

/** Every kind of the Customize tab. Identity and the display name are not link kinds and stay outside. */
export const CUSTOMIZE_KINDS = [
  'field-override',
  'power-source',
  'lock-door-sensor',
  'follow-switch',
  'keyed-items',
  'event',
  'config-extension',
  'cap-link',
  'linked-devices',
  'linked-actions',
  'triggered-by',
  'provider',
] as const
export type CustomizeKind = (typeof CUSTOMIZE_KINDS)[number]

/** The pieces a kind may be missing. */
export const CUSTOMIZE_PIECES = [
  'discriminant',
  'ownerRow',
  'dialog',
  'remove',
  'enabled',
  'linkedSide',
  'stamp',
] as const
export type CustomizePiece = (typeof CUSTOMIZE_PIECES)[number]

/** Phase 2 migrates a kind's UI and storage; phase 3 adds the linked side. */
export type CustomizeGapPhase = 2 | 3

/** A piece the kind lacks today: the only accepted way to omit one. */
export interface PieceGap<P extends CustomizePiece> {
  readonly gap: { readonly piece: P; readonly phase: CustomizeGapPhase }
}

export interface PiecePresent<T> {
  readonly present: T
}

/** The piece `P` is either wired to an implementation or a gap that names `P`. */
export type Piece<P extends CustomizePiece, T> = PiecePresent<T> | PieceGap<P>

/**
 * The kinds of implementation a spec points at, named once by the client that
 * builds the registry. `component` is a table row / dialog, `control` a switch,
 * `confirm` the remove hook, `linkedView` the "Used by" component and
 * `stampPlan` what plans a stamped save.
 */
export interface CustomizeImplTypes {
  readonly component: unknown
  readonly confirm: unknown
  readonly control: unknown
  readonly linkedView: unknown
  readonly stampPlan: unknown
}

export interface ImplComponent<I extends CustomizeImplTypes> {
  readonly component: I['component']
}
export interface ImplConfirm<I extends CustomizeImplTypes> {
  readonly confirm: I['confirm']
}
export interface ImplControl<I extends CustomizeImplTypes> {
  readonly control: I['control']
}

/** Where a kind lives. The discriminant is explicit, never inferred from the shape of another kind. */
export type CustomizeStorageShape =
  | 'composition-feature'
  | 'extension-slot'
  | 'automation'
  | 'action-links'
  | 'binding-activation'

/**
 * A piece the kind does not need, with the reason: not a gap, because nothing
 * is missing. A kind whose record has no other record to be told apart from
 * (its own store), or whose control has nothing to pick, says so here instead
 * of faking the piece.
 */
export interface NotNeeded {
  readonly notNeeded: string
}

export interface CustomizeDiscriminant {
  /** The stored field that tells this kind apart, e.g. `kind`. */
  readonly key: string
  /** Its value for this kind. */
  readonly value: string
}

export interface CustomizeStorageSpec {
  readonly shape: CustomizeStorageShape
  readonly discriminant: Piece<'discriminant', CustomizeDiscriminant> | NotNeeded
}

export interface NotTogglable {
  /** Why the stored record has no `enabled`. */
  readonly notTogglable: string
}

export interface CustomizeOwnerSpec<I extends CustomizeImplTypes> {
  /** The row (or cell set) in the single `CustomizeTable`. */
  readonly row: Piece<'ownerRow', ImplComponent<I>>
  /** Add/Edit dialog built on the common `SourceSelector`. */
  readonly dialog: Piece<'dialog', ImplComponent<I>> | NotNeeded
  /** Remove through `useConfirmRemove`. */
  readonly remove: Piece<'remove', ImplConfirm<I>> | NotNeeded
  /** The library `Switch` bound to the stored `enabled`, or the reason the kind cannot be toggled. */
  readonly enabled: Piece<'enabled', ImplControl<I>> | NotTogglable
}

/** "Used by", computed on read from the owner's record; its removal edits the owner's record. */
export interface CustomizeLinkedSideSpec<I extends CustomizeImplTypes> {
  readonly view: I['linkedView']
}

/** The stamp every save carries and the next save takes from the write's answer. */
export interface CustomizeStampSpec<I extends CustomizeImplTypes> {
  readonly field: string
  readonly plan: I['stampPlan']
}

export interface CustomizeKindSpec<I extends CustomizeImplTypes> {
  readonly kind: CustomizeKind
  readonly storage: CustomizeStorageSpec
  readonly owner: CustomizeOwnerSpec<I>
  /** `notNeeded` only for a kind whose stored record names no other device. */
  readonly linkedSide: Piece<'linkedSide', CustomizeLinkedSideSpec<I>> | NotNeeded
  /**
   * `notNeeded` only for a kind whose write is ONE absolute row that the last
   * write simply replaces: there is nothing a stale read could overwrite.
   */
  readonly stamp: Piece<'stamp', CustomizeStampSpec<I>> | NotNeeded
}

export type CustomizeRegistry<I extends CustomizeImplTypes> = Readonly<
  Record<CustomizeKind, CustomizeKindSpec<I>>
>

/** One gap of one kind, as the coverage guard and the inventory list them. */
export interface DeclaredGap {
  readonly kind: CustomizeKind
  readonly piece: CustomizePiece
  readonly phase: CustomizeGapPhase
}

/** A `notNeeded` / `notTogglable` reason a kind declares, for the guard that refuses an empty one. */
export interface DeclaredReason {
  readonly kind: CustomizeKind
  readonly piece: CustomizePiece
  readonly reason: string
}

function gapOf<P extends CustomizePiece, T>(
  piece: Piece<P, T> | NotNeeded,
): PieceGap<P>['gap'] | null {
  return 'gap' in piece ? piece.gap : null
}

/** Every gap a spec declares, in piece order. */
export function gapsOf<I extends CustomizeImplTypes>(
  spec: CustomizeKindSpec<I>,
): readonly DeclaredGap[] {
  const found = [
    gapOf(spec.storage.discriminant),
    gapOf(spec.owner.row),
    gapOf(spec.owner.dialog),
    gapOf(spec.owner.remove),
    'notTogglable' in spec.owner.enabled ? null : gapOf(spec.owner.enabled),
    gapOf(spec.linkedSide),
    gapOf(spec.stamp),
  ]
  return found.flatMap((g) =>
    g === null ? [] : [{ kind: spec.kind, piece: g.piece, phase: g.phase }],
  )
}

/** Every reason a spec gives for a piece it does not need, in piece order. */
export function reasonsOf<I extends CustomizeImplTypes>(
  spec: CustomizeKindSpec<I>,
): readonly DeclaredReason[] {
  const out: DeclaredReason[] = []
  const add = (piece: CustomizePiece, reason: string): void => {
    out.push({ kind: spec.kind, piece, reason })
  }
  if ('notNeeded' in spec.storage.discriminant)
    add('discriminant', spec.storage.discriminant.notNeeded)
  if ('notNeeded' in spec.owner.dialog) add('dialog', spec.owner.dialog.notNeeded)
  if ('notNeeded' in spec.owner.remove) add('remove', spec.owner.remove.notNeeded)
  if ('notTogglable' in spec.owner.enabled) add('enabled', spec.owner.enabled.notTogglable)
  if ('notNeeded' in spec.linkedSide) add('linkedSide', spec.linkedSide.notNeeded)
  if ('notNeeded' in spec.stamp) add('stamp', spec.stamp.notNeeded)
  return out
}

/** The implementations a spec has wired, for the spec that proves they resolve. */
export function implsOf<I extends CustomizeImplTypes>(
  spec: CustomizeKindSpec<I>,
): readonly unknown[] {
  const impls: unknown[] = []
  if ('present' in spec.owner.row) impls.push(spec.owner.row.present.component)
  if ('present' in spec.owner.dialog) impls.push(spec.owner.dialog.present.component)
  if ('present' in spec.owner.remove) impls.push(spec.owner.remove.present.confirm)
  if ('present' in spec.owner.enabled) impls.push(spec.owner.enabled.present.control)
  if ('present' in spec.linkedSide) impls.push(spec.linkedSide.present.view)
  if ('present' in spec.stamp) impls.push(spec.stamp.present.plan)
  return impls
}
