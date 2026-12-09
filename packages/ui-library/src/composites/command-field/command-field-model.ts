/** Which columns the command field draws, in which order, and when a step may be left. */
export type CommandOrder = 'device-first' | 'command-first'
export type CommandColumnId = 'device' | 'command' | 'value'

export function commandFieldColumnIds(order: CommandOrder): readonly CommandColumnId[] {
  return order === 'device-first' ? ['device', 'command', 'value'] : ['command', 'device', 'value']
}

export interface CommandLeaveContext {
  readonly hasTarget: boolean
  readonly hasCommand: boolean
}

/** A step moves on only once the thing it asks for is picked. */
export function canLeaveCommandColumn(id: CommandColumnId, ctx: CommandLeaveContext): boolean {
  if (id === 'device') return ctx.hasTarget
  if (id === 'command') return ctx.hasCommand
  return true
}

/** A narrow layout opens on the last step once both are chosen. */
export function initialCommandStep(ctx: CommandLeaveContext): number {
  return ctx.hasTarget && ctx.hasCommand ? 2 : 0
}
