/**
 * What a "Run code" step may name (D1305). Its text runs in the automation's own block with `ctx`
 * and `vars`. Blocks written before D1305 also held the whole engine, so a step could reach its
 * parts by name; those parts are in `automation/run/` now, and such a step fails when it runs.
 *
 * This is a reader of words, not a parser, so what it finds is a SUSPICION: it warns the person who
 * saves, and stops only what rewrites blocks with nobody watching. It never refuses a save.
 *
 * It errs towards silence. Declarations are not scoped: a name the step declares anywhere (a
 * variable, a parameter, a type, a label) is taken for its own everywhere in it, so a real use
 * elsewhere in the same text passes unseen. Such a use still fails the step when it runs, by name.
 */
import type { AutomationAction } from '../recipe.js'

/** Every value the blocks written before D1305 held where a code step ran, and no longer hold. */
export const NAMES_CODE_STEPS_LOST: ReadonlySet<string> = new Set(
  `
  abortableSleep ACTION_TARGET_INVALIDATION_EVENTS ActionTargetResolver actuate
  actuateTarget admitAndRun awaitLockPrincipal BecomesWatch BLOCK_ID buildTriggerTrace
  callCap capToRouterKey claimManualRuns collectWhenMirrorSources ConditionMirror
  coreBlockIdFromAddonId cronMatches describeHold DetectionTriggerFilter DeviceFiredWatch
  deviceTags disposers evaluateAudioTrigger evaluateCondition evaluateStateTree
  evaluateStationaryTrigger evaluateStepCondition evaluateWhenTree EventCategory
  eventLeafIdAt execute FaultRaisedWatch feedHolds flushSkip gate GUARD_HOLD_TREES
  guardHolds guardMirror HAS_DOMAIN_TARGET HAS_HOLD HAS_ON_FOR HAS_TIME holds holdTargetOn
  holdTimer HoldTracker isSkippedTrace KEEP_TRACES lastRunStartedAt loadState
  lockPrincipalPasses lockPrincipalVarsOf matchField MAX_TIMER_MS mergeSkipTraces mirror
  MIRROR_SOURCES mirrorFetchers newRunId nextMinuteBoundary nextOccurrence
  nextScheduleMoment nextTimeBoundaryInMs observeHoldLeaves ON_FOR_FIELDS onFor OnForHolds
  pendingSkip persistOnFor queue readCapSlice readFault readField ready RECONCILE_MS record
  refreshMirror refreshServices refreshSite renderTemplates repeatLoopFields
  resolveNumericInput resolveStepArgs resolveStepArgsWithTemplates retryOnForRestore run
  RUN_MODE runActionBody runActions runCounter runForDevices RunGate runHttpBody
  runningTokens runNotifyBody runProbeBody runSetBody runSteps runWaitUntilBody send
  sendChain sendToExportedTarget SERVICE_REFS serviceChangeOf serviceTick
  ServiceValueDirectory serviceValues site siteFor siteWithModes siteWithPhase SKIP_FLUSH_MS
  skipTimer skipTrace STABLE_ID_INVALIDATION_EVENTS StableIdDirectory stableIds stampUnknown
  STATE_ONLY stateWaiters stateWatching STEP_META steps stopped substitute switchRunLimitOf
  targets tcpConnect token toTraceScalar treeWasTrue validateTimeSpecForSite vocabCall
  waitForWake warnMissingVar WHEN zoneOnlySite
`
    .trim()
    .split(/\s+/),
)

interface Token {
  readonly kind: 'word' | 'mark'
  readonly text: string
  /** The first of its line: a statement or a member may start here without a `;`. */
  readonly line: boolean
}

/** After one of these a `/` starts a pattern, not a division. */
const BEFORE_PATTERN = new Set(
  'return typeof case in of do else void delete throw new await yield instanceof'.split(' '),
)

/** A `(…)` after one of these is the head of a statement, so what follows it starts a new one. */
const TAKES_NO_PARAMETERS = new Set(['if', 'while', 'for', 'switch', 'with'])

/** A whole pattern and what may follow one: after a `}` nothing else tells it from a division. */
const WHOLE_PATTERN =
  /^\/(?![/*\s])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*\s*(?:[.),;]|\n|$)/

/** The end of a quoted text or of a pattern opened at `start`. */
function endOfQuoted(code: string, start: number): number {
  const quote = code.charAt(start)
  let inClass = false
  for (let i = start + 1; i < code.length; i += 1) {
    const ch = code.charAt(i)
    if (ch === '\\') i += 1
    else if (ch === '\n') return i
    else if (quote === '/' && ch === '[') inClass = true
    else if (quote === '/' && ch === ']') inClass = false
    else if (ch === quote && !inClass) return i + 1
  }
  return code.length
}

/** Words and punctuation, without comments, texts and patterns; what a template inserts is kept. */
function tokensOf(code: string): readonly Token[] {
  const tokens: Token[] = []
  /** Open braces; `true` = it was opened by a template's `${`. */
  const braces: boolean[] = []
  /** Open parentheses; `true` = the head of an `if`, a `while`… */
  const heads: boolean[] = []
  let closedHead = false
  let i = 0
  let lineOf = -1
  let line = 0
  const push = (kind: Token['kind'], text: string): void => {
    tokens.push({ kind, text, line: line !== lineOf })
    lineOf = line
  }
  const readTemplate = (): void => {
    while (i < code.length) {
      if (code.charAt(i) === '\\') i += 2
      else if (code.charAt(i) === '`') {
        i += 1
        return
      } else if (code.startsWith('${', i)) {
        braces.push(true)
        push('mark', '(')
        i += 2
        return
      } else i += 1
    }
  }
  while (i < code.length) {
    const ch = code.charAt(i)
    const last = tokens.at(-1)
    const word = /^[\p{ID_Start}$_#][\p{ID_Continue}$]*/u.exec(code.slice(i, i + 200))?.[0]
    if (word !== undefined) {
      push('word', word)
      i += word.length
    } else if (/\s/.test(ch)) {
      if (ch === '\n') line += 1
      i += 1
    } else if (code.startsWith('//', i)) {
      const end = code.indexOf('\n', i)
      i = end < 0 ? code.length : end
    } else if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2)
      i = end < 0 ? code.length : end + 2
    } else if (ch === '"' || ch === "'") {
      i = endOfQuoted(code, i)
      push('mark', '""')
    } else if (ch === '`') {
      push('mark', '""')
      i += 1
      readTemplate()
    } else if (ch === '/' && startsPattern(last, closedHead, code.slice(i, i + 500))) {
      i = endOfQuoted(code, i)
      push('mark', '""')
    } else if (/\d/.test(ch)) {
      i += /^[\w.]+/.exec(code.slice(i, i + 200))?.[0].length ?? 1
      push('mark', '0')
    } else if (ch === '}' && braces.pop() === true) {
      push('mark', ')')
      i += 1
      readTemplate()
    } else {
      if (ch === '{') braces.push(false)
      if (ch === '(') heads.push(last?.kind === 'word' && TAKES_NO_PARAMETERS.has(last.text))
      if (ch === ')') closedHead = heads.pop() === true
      const text = ['...', '=>', '?.'].find((mark) => code.startsWith(mark, i)) ?? ch
      push('mark', text)
      i += text.length
    }
  }
  return tokens
}

function startsPattern(last: Token | undefined, closedHead: boolean, rest: string): boolean {
  if (last === undefined) return true
  if (last.kind === 'word') return BEFORE_PATTERN.has(last.text)
  if (last.text === ')') return closedHead
  if (last.text === '}') return WHOLE_PATTERN.test(rest)
  return ![']', '""', '0'].includes(last.text)
}

const OPENS = new Set(['(', '[', '{'])
const CLOSES = new Set([')', ']', '}'])

/** The index of the bracket that closes the one at `open`. */
function closeOf(tokens: readonly Token[], open: number): number {
  let depth = 0
  for (let i = open; i < tokens.length; i += 1) {
    const text = tokens[i]?.text ?? ''
    if (OPENS.has(text)) depth += 1
    if (CLOSES.has(text)) depth -= 1
    if (depth === 0) return i
  }
  return tokens.length
}

/** What a `const` / `let` / `var` at `start` declares: its names and its destructured names. */
function declaredFrom(tokens: readonly Token[], start: number): readonly string[] {
  const names: string[] = []
  let i = start + 1
  for (;;) {
    const target = tokens[i]
    if (target === undefined) return names
    if (target.kind === 'word') names.push(target.text)
    else if (OPENS.has(target.text)) {
      const close = closeOf(tokens, i)
      names.push(...wordsOf(tokens.slice(i, close)))
      i = close
    } else return names
    // on to the comma before the next one, over the value
    for (i += 1; i < tokens.length && tokens[i]?.text !== ','; i += 1) {
      const text = tokens[i]?.text ?? ''
      if (text === ';' || CLOSES.has(text) || DECLARES.has(text)) return names
      if (OPENS.has(text)) i = closeOf(tokens, i)
    }
    i += 1
  }
}

const DECLARES = new Set(['const', 'let', 'var'])
const wordsOf = (tokens: readonly Token[]): readonly string[] =>
  tokens.flatMap((token) => (token.kind === 'word' ? [token.text] : []))

/** After one of these a type goes on. */
const TYPE_GOES_ON = new Set(
  '| & . : = < , ? => extends is keyof typeof readonly infer asserts'.split(' '),
)

/** Over the `: Type` that may stand between the parameters and the body. */
function pastReturnType(tokens: readonly Token[], start: number): number {
  if (tokens[start]?.text !== ':') return start
  let angles = 0
  for (let i = start + 1; i < tokens.length; i += 1) {
    const text = tokens[i]?.text ?? ''
    const isOperand = TYPE_GOES_ON.has(tokens[i - 1]?.text ?? '')
    if (text === '[' || (isOperand && OPENS.has(text))) i = closeOf(tokens, i)
    else if (text === '<') angles += 1
    else if (text === '>') angles -= 1
    else if (tokens[i]?.kind === 'mark' && !['|', '&', '.', '""', '0'].includes(text)) {
      if (angles === 0) return i
    }
  }
  return tokens.length
}

interface WithoutTypes {
  readonly tokens: readonly Token[]
  readonly names: readonly string[]
}

/** The text without its `type`, `interface` and `enum` declarations, and the names they declare. */
function withoutTypes(tokens: readonly Token[]): WithoutTypes {
  const kept: Token[] = []
  const names: string[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const [word, name, after] = [tokens[i], tokens[i + 1], tokens[i + 2]?.text ?? '']
    const end =
      name?.kind !== 'word'
        ? undefined
        : word?.text === 'interface' || word?.text === 'enum'
          ? closeOf(
              tokens,
              tokens.findIndex(({ text }, at) => at > i && text === '{'),
            )
          : word?.text === 'type' && (after === '=' || after === '<')
            ? endOfType(tokens, i + 3)
            : undefined
    if (word === undefined) continue
    if (end === undefined || name === undefined) kept.push(word)
    else {
      names.push(name.text)
      i = end
    }
  }
  return { tokens: kept, names }
}

/** The last token of a `type A = …`: up to a `;`, or to a line that does not go on with it. */
function endOfType(tokens: readonly Token[], start: number): number {
  for (let i = start; i < tokens.length; i += 1) {
    const { text, line } = tokens[i] ?? { text: ';', line: false }
    if (text === ';') return i
    if (line && !TYPE_GOES_ON.has(text) && !TYPE_GOES_ON.has(tokens[i - 1]?.text ?? '')) {
      return i - 1
    }
    if (OPENS.has(text)) i = closeOf(tokens, i)
  }
  return tokens.length
}

const MODIFIERS = new Set(
  '* static get set async readonly private public protected declare abstract override accessor'.split(
    ' ',
  ),
)

/** Where a statement or a member may start: after a brace, a `;`, or on a line of its own. */
function startsAt(tokens: readonly Token[], i: number): boolean {
  const before = tokens[i - 1]
  if (before === undefined || ['{', '}', ';'].includes(before.text)) return true
  const isValueEnd = before.kind === 'word' || [')', ']', '>', '""', '0'].includes(before.text)
  return tokens[i]?.line === true && isValueEnd
}

/** The positions of the names of the members in every class body. */
function membersOf(tokens: readonly Token[]): ReadonlySet<number> {
  const members = new Set<number>()
  tokens.forEach(({ text }, at) => {
    if (text !== 'class' || tokens[at - 1]?.text === '.') return
    let open = at + 1
    while (open < tokens.length && tokens[open]?.text !== '{') {
      open = tokens[open]?.text === '(' ? closeOf(tokens, open) + 1 : open + 1
    }
    const close = closeOf(tokens, open)
    for (let i = open + 1; i < close; i += 1) {
      if (OPENS.has(tokens[i]?.text ?? '')) i = closeOf(tokens, i)
      else if (startsAt(tokens, i) || MODIFIERS.has(tokens[i - 1]?.text ?? '')) members.add(i)
    }
  })
  return members
}

/** The names the text declares: variables, functions, classes, parameters and labels. */
function declaredIn(tokens: readonly Token[]): ReadonlySet<string> {
  const names = tokens.flatMap((token, i): readonly string[] => {
    const before = tokens[i - 1]?.text ?? ''
    if (token.kind === 'word') {
      if (DECLARES.has(token.text)) return declaredFrom(tokens, i)
      if (token.text === 'function' || token.text === 'class') {
        const name = tokens[tokens[i + 1]?.text === '*' ? i + 2 : i + 1]
        return name?.kind === 'word' ? [name.text] : []
      }
      const isLabel = LABELLED.has(tokens[i + 2]?.text ?? '') && startsAt(tokens, i)
      const next = tokens[i + 1]?.text
      return next === '=>' || (next === ':' && isLabel) ? [token.text] : []
    }
    if (token.text !== '(' || TAKES_NO_PARAMETERS.has(before)) return []
    const close = closeOf(tokens, i)
    const isFunction = before === 'function' || tokens[i - 2]?.text === 'function'
    const after = tokens[pastReturnType(tokens, close + 1)]?.text ?? ''
    return isFunction || after === '=>' || after === '{' ? wordsOf(tokens.slice(i, close)) : []
  })
  return new Set(names)
}

const LABELLED = new Set(['for', 'while', 'do', '{', 'switch'])

/** `{ name: … }`, `{ name?: … }` and `{ async name() { … } }`: the name of a member, not a use. */
function isKeyAt(tokens: readonly Token[], i: number): boolean {
  const before = tokens[i - 1]?.text ?? ''
  const isFirst = before === ',' || startsAt(tokens, i) || MODIFIERS.has(before)
  const [next, afterNext] = [tokens[i + 1]?.text, tokens[i + 2]?.text]
  if (next === '(') {
    const after = tokens[closeOf(tokens, i + 1) + 1]?.text
    return after === '{' || (isFirst && after === ':')
  }
  return isFirst && (next === ':' || (next === '?' && afterNext === ':'))
}

/** The names a step seems to use that only a block written before D1305 had, each once, in order. */
export function namesCodeStepLost(code: string): readonly string[] {
  const { tokens, names } = withoutTypes(tokensOf(code))
  const own = new Set([...declaredIn(tokens), ...names])
  const members = membersOf(tokens)
  const used = tokens.flatMap((token, i): readonly string[] => {
    if (token.kind !== 'word' || !NAMES_CODE_STEPS_LOST.has(token.text)) return []
    const before = tokens[i - 1]?.text
    const isProperty = before === '.' || before === '?.'
    const isName = members.has(i) || isKeyAt(tokens, i) || own.has(token.text)
    return isProperty || isName ? [] : [token.text]
  })
  return [...new Set(used)]
}

/** A "Run code" step that seems to name what it can no longer reach. */
export interface CodeStepWithLostNames {
  /** Its place in the list, from 1, as the editor numbers it. */
  readonly step: number
  readonly names: readonly string[]
}

/** The steps to warn about; the schema allows a code step only in the automation's own list. */
export function codeStepsWithLostNames(
  actions: readonly AutomationAction[],
): readonly CodeStepWithLostNames[] {
  return actions.flatMap((action, at) => {
    const names = action.kind === 'code' ? namesCodeStepLost(action.code) : []
    return names.length === 0 ? [] : [{ step: at + 1, names }]
  })
}
