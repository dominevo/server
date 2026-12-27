/**
 * When the load of a node needs attention (planning#1667): the one place that says it. The processor
 * is judged on the MEAN of a window, never on one sample: a burst is what a processor is for.
 */
export const NODE_CPU_ATTENTION_PERCENT = 90
export const NODE_MEMORY_ATTENTION_PERCENT = 85

/** `null` = not measured, which is neither fine nor not. */
export function nodeLoadState(
  percent: number | null,
  attentionPercent: number,
): 'fine' | 'attention' | 'unknown' {
  if (percent === null) return 'unknown'
  return percent >= attentionPercent ? 'attention' : 'fine'
}
