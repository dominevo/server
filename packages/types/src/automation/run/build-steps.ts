/** The recipe's steps as the shared step runner takes them (`runSteps`). */
import { sendToExportedTarget } from '../export-entities.js'
import {
  type AutomationAction,
  type AutomationRepeatLoop,
  NUMERIC_NEEDS_ACTION,
  stepGuardOf,
  waitSecondsOf,
} from '../recipe.js'
import {
  type BodyEnv,
  repeatLoopFields,
  runActionBody,
  runHttpBody,
  runNotifyBody,
  runProbeBody,
  runSetBody,
  runWaitUntilBody,
} from '../step-bodies.js'
import type { StepConditionReading } from '../step-condition.js'
import {
  commandStepMeta,
  type RunnableStep,
  type StepMeta,
  type StepScope,
} from '../step-runner.js'
import { collectWhenMirrorSources } from '../condition-eval.js'
import type { AutomationWhen } from '../when.js'
import type { AutomationCodeSteps } from './code-steps.js'
import type { DeviceCommands } from './device-commands.js'
import type { AutomationHost } from './host.js'

/** One run, as its steps see it. */
export interface StepRun {
  readonly env: BodyEnv
  /** Read a condition of the recipe NOW; `path` is where it sits. */
  readonly condition: (when: AutomationWhen, path: string) => Promise<StepConditionReading>
  /** Resolve at a report of one of these devices (null = any), and no later than `ms`. */
  readonly nextWake: (ms: number, deviceIds: readonly number[] | null) => Promise<void>
}

export interface StepParts {
  readonly host: AutomationHost
  readonly commands: DeviceCommands
  readonly codeSteps: AutomationCodeSteps
}

/** The steps that hold other steps: the runner reads their lists and never calls their `run`. */
type BlockStepKind = 'choose' | 'parallel' | 'repeat'
type PlainAction = Exclude<AutomationAction, { kind: BlockStepKind }>

const runNothing = async (): Promise<void> => {}

/** What a step trace shows before the step runs. An unknown action id fails when the step runs, not here. */
function stepMetaOf(action: AutomationAction): StepMeta {
  return action.kind === 'command'
    ? commandStepMeta(action.target, action.actionId)
    : { kind: action.kind }
}

/** Only a literal reaches here: a bound wait is refused when the automation is saved. */
function literalWaitMs(step: Parameters<typeof waitSecondsOf>[0]): number {
  const seconds = waitSecondsOf(step)
  if (seconds === null) throw new Error(NUMERIC_NEEDS_ACTION)
  return seconds * 1000
}

function continuesOnError(action: AutomationAction): boolean {
  return 'continueOnError' in action && action.continueOnError === true
}

/**
 * The devices whose report can change a tree's answer; null when one is named by a stable id (any
 * report wakes it). A service value wakes every paused run by its own event.
 */
function wakeDevicesOf(when: AutomationWhen): readonly number[] | null {
  const sources = collectWhenMirrorSources(when).filter((source) => source.kind !== 'service')
  const ids = sources.flatMap((source) => (source.kind === 'device' ? [source.deviceId] : []))
  return ids.length === sources.length ? [...new Set(ids)] : null
}

export function buildAutomationSteps(
  actions: readonly AutomationAction[],
  parts: StepParts,
  run: StepRun,
): readonly RunnableStep[] {
  return new StepBuilder(parts, run).list(actions, 'actions')
}

class StepBuilder {
  constructor(
    private readonly parts: StepParts,
    private readonly run: StepRun,
  ) {}

  list(actions: readonly AutomationAction[], path: string): readonly RunnableStep[] {
    return actions.map((action, at) => {
      const step = this.step(action, `${path}.${at}`)
      return action.enabled === false ? { ...step, disabled: true } : step
    })
  }

  private step(action: AutomationAction, path: string): RunnableStep {
    const meta = stepMetaOf(action)
    switch (action.kind) {
      case 'choose': {
        const otherwise = this.list(action.else ?? [], `${path}.else`)
        return {
          meta,
          run: runNothing,
          choose: {
            branches: action.branches.map((branch, b) => ({
              guard: () => this.run.condition(branch.if, `${path}.branches.${b}.if`),
              steps: this.list(branch.steps, `${path}.branches.${b}.steps`),
            })),
            ...(otherwise.length === 0 ? {} : { otherwise }),
          },
        }
      }
      case 'parallel':
        return { meta, run: runNothing, parallel: this.list(action.steps, `${path}.steps`) }
      case 'repeat':
        return {
          meta,
          run: runNothing,
          repeat: {
            steps: this.list(action.steps, `${path}.steps`),
            ...this.loopFields(action.loop, path),
          },
        }
      default:
        return {
          meta,
          ...this.guardFields(action, path),
          ...(continuesOnError(action) ? { continueOnError: true } : {}),
          run: async (scope) => {
            await this.body(action, path, scope)
          },
        }
    }
  }

  /** How a `repeat` decides its iterations. */
  private loopFields(loop: AutomationRepeatLoop, path: string) {
    const read = async (when: AutomationWhen): Promise<StepConditionReading> =>
      loop.by === 'while' || loop.by === 'until'
        ? this.run.condition(when, `${path}.loop.when`)
        : { result: 'unknown', reason: 'no condition', observedFalse: false }
    return repeatLoopFields(loop, { ...this.run.env, read }, path.split('.').length > 2)
  }

  /** A step's `if` (#472) and its else list. */
  private guardFields(
    action: PlainAction,
    path: string,
  ): Pick<RunnableStep, 'guard' | 'otherwise'> {
    const when = stepGuardOf(action)
    if (when === undefined) return {}
    const otherwise = this.list(
      action.kind === 'wait' || action.kind === 'command' ? (action.else ?? []) : [],
      `${path}.else`,
    )
    return {
      guard: () => this.run.condition(when, `${path}.if`),
      ...(otherwise.length === 0 ? {} : { otherwise }),
    }
  }

  /** What a plain step does. The bodies are the ones an Action runs too (step-bodies.ts). */
  private body(action: PlainAction, path: string, scope: StepScope): Promise<void> | void {
    const { host, commands } = this.parts
    const { env } = this.run
    switch (action.kind) {
      case 'wait':
        return env.sleep(literalWaitMs(action))
      case 'command':
        return action.onFor === undefined
          ? commands.actuate(scope, action.target, action.actionId, action.args ?? {}, env.vars)
          : commands.holdOn(
              scope,
              action.target,
              action.actionId,
              action.onFor.seconds * 1000,
              env.vars,
            )
      case 'action':
        // awaited: the step takes THAT run's outcome
        return runActionBody(action, {
          ...env,
          run: (input) =>
            host.api.actions.run.mutate({
              actionId: input.actionId,
              variables: input.variables,
              wait: true,
              origin: { blockId: host.blockId ?? undefined },
            }),
        })
      case 'notify':
        return runNotifyBody(action, {
          ...env,
          send: (input) =>
            sendToExportedTarget(host.api, host.logger, {
              exporter: 'automation',
              targetId: input.targetId,
              notification: {
                body: input.body,
                ...(input.title === undefined ? {} : { title: input.title }),
              },
              ...(input.buttons === undefined ? {} : { buttons: input.buttons }),
            }),
        })
      case 'probe':
        return runProbeBody(action, scope, { ...env, connect: host.connect })
      case 'http-request':
        return runHttpBody(action, scope, { ...env, fetch: host.fetch })
      case 'stop':
        return scope.stop(String(env.substitute(action.reason)), action.outcome)
      case 'set':
        return runSetBody(action, env)
      case 'wait-until': {
        const wakeDevices = wakeDevicesOf(action.when)
        return runWaitUntilBody(
          action,
          scope,
          {
            ...env,
            read: () => this.run.condition(action.when, `${path}.when`),
            nextWake: (ms) => this.run.nextWake(ms, wakeDevices),
          },
          path,
        )
      }
      case 'code': {
        const code = this.parts.codeSteps[path]
        if (code === undefined) throw new Error(`the code of step ${path} is not in this block`)
        return code({ vars: env.vars, scope, env, sleep: env.sleep })
      }
    }
  }
}
