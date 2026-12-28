/**
 * What a "Run code" step may name (D1305). Its text runs in the automation's own block with `ctx`
 * and `vars`. Blocks written before D1305 also held the whole engine, so a step could reach its
 * parts by name; those parts are in `automation/run/` now, and such a step would only fail when it
 * runs. The generator asks here first, so the save is refused with the step and the name.
 *
 * The text is read, never evaluated and not fully parsed: a name the step declares itself, a
 * property, an object key, a string and a comment are not a use.
 */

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

type Token = { readonly kind: 'word' | 'mark'; readonly text: string }

/** After one of these a `/` starts a pattern, not a division. */
const BEFORE_PATTERN = new Set(
  'return typeof case in of do else void delete throw new await yield instanceof'.split(' '),
)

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
  let i = 0
  const readTemplate = (): void => {
    while (i < code.length) {
      if (code.charAt(i) === '\\') i += 2
      else if (code.charAt(i) === '`') {
        i += 1
        return
      } else if (code.startsWith('${', i)) {
        braces.push(true)
        tokens.push({ kind: 'mark', text: '(' })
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
      tokens.push({ kind: 'word', text: word })
      i += word.length
    } else if (/\s/.test(ch)) i += 1
    else if (code.startsWith('//', i)) {
      const end = code.indexOf('\n', i)
      i = end < 0 ? code.length : end
    } else if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2)
      i = end < 0 ? code.length : end + 2
    } else if (ch === '"' || ch === "'") {
      i = endOfQuoted(code, i)
      tokens.push({ kind: 'mark', text: '""' })
    } else if (ch === '`') {
      tokens.push({ kind: 'mark', text: '""' })
      i += 1
      readTemplate()
    } else if (ch === '/' && startsPattern(last)) {
      i = endOfQuoted(code, i)
      tokens.push({ kind: 'mark', text: '""' })
    } else if (/\d/.test(ch)) {
      i += /^[\w.]+/.exec(code.slice(i, i + 200))?.[0].length ?? 1
      tokens.push({ kind: 'mark', text: '0' })
    } else if (ch === '}' && braces.pop() === true) {
      tokens.push({ kind: 'mark', text: ')' })
      i += 1
      readTemplate()
    } else {
      if (ch === '{') braces.push(false)
      const text = ['...', '=>', '?.'].find((mark) => code.startsWith(mark, i)) ?? ch
      tokens.push({ kind: 'mark', text })
      i += text.length
    }
  }
  return tokens
}

function startsPattern(last: Token | undefined): boolean {
  if (last === undefined) return true
  if (last.kind === 'word') return BEFORE_PATTERN.has(last.text)
  return ![')', ']', '}', '""', '0'].includes(last.text)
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
/** A `(…) {` after one of these is a statement; after anything else its words are parameters. */
const TAKES_NO_PARAMETERS = new Set(['if', 'while', 'for', 'switch', 'with'])

const wordsOf = (tokens: readonly Token[]): readonly string[] =>
  tokens.flatMap((token) => (token.kind === 'word' ? [token.text] : []))

/** Over the `: Type` that may stand between the parameters and the body. */
function pastReturnType(tokens: readonly Token[], start: number): number {
  if (tokens[start]?.text !== ':') return start
  const body = tokens.findIndex(
    ({ kind, text }, i) =>
      i > start && kind === 'mark' && !['.', '<', '>', '[', ']', '|', '&', '""'].includes(text),
  )
  return body < 0 ? tokens.length : body
}

/** The names the text declares: variables, functions, classes and parameters. */
function declaredIn(tokens: readonly Token[]): ReadonlySet<string> {
  const names = tokens.flatMap((token, i): readonly string[] => {
    if (token.kind === 'word') {
      if (DECLARES.has(token.text)) return declaredFrom(tokens, i)
      if (token.text === 'function' || token.text === 'class') {
        const name = tokens[tokens[i + 1]?.text === '*' ? i + 2 : i + 1]
        return name?.kind === 'word' ? [name.text] : []
      }
      return tokens[i + 1]?.text === '=>' ? [token.text] : []
    }
    if (token.text !== '(') return []
    const close = closeOf(tokens, i)
    const after = tokens[pastReturnType(tokens, close + 1)]?.text
    const isParameters =
      after === '=>' || (after === '{' && !TAKES_NO_PARAMETERS.has(tokens[i - 1]?.text ?? ''))
    return isParameters ? wordsOf(tokens.slice(i, close)) : []
  })
  return new Set(names)
}

/** `{ name: … }`, `{ name?: … }` and `{ name() { … } }`: the name of a member, not a use. */
function isKeyAt(tokens: readonly Token[], i: number): boolean {
  if (!['{', ',', ';', '}'].includes(tokens[i - 1]?.text ?? '')) return false
  const [next, afterNext] = [tokens[i + 1]?.text, tokens[i + 2]?.text]
  if (next === '(') return tokens[closeOf(tokens, i + 1) + 1]?.text === '{'
  return next === ':' || (next === '?' && afterNext === ':')
}

/** The names a step uses that only a block written before D1305 had, each once, in the order of use. */
export function namesCodeStepLost(code: string): readonly string[] {
  const tokens = tokensOf(code)
  const own = declaredIn(tokens)
  const used = tokens.flatMap((token, i): readonly string[] => {
    if (token.kind !== 'word' || !NAMES_CODE_STEPS_LOST.has(token.text)) return []
    const before = tokens[i - 1]?.text
    const isProperty = before === '.' || before === '?.'
    return isProperty || isKeyAt(tokens, i) || own.has(token.text) ? [] : [token.text]
  })
  return [...new Set(used)]
}
