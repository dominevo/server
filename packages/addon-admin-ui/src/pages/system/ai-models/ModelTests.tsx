/**
 * AI -> Test: one fixed test per function of a model, with its outcome, its time and, when it goes
 * wrong, why. The tests carry sample data only. The hub keeps an outcome on the record, so the tab
 * opens on what the last run found.
 */
import type { AiAbilityState } from '@dominevo/types'
import { mayBeSwitchedOn } from '@dominevo/types'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorBox,
  formatLocaleDateTime,
  formatLocaleFixed,
  Label,
  Progress,
  SECTION_BODY,
  SectionCard,
  Select,
  Skeleton,
  useConfirm,
  useIsPhone,
  useSystem,
} from '@dominevo/ui-library'
import type { DataColumn } from '@dominevo/ui-library'
import { FlaskConical, Loader2, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { MODEL_ABILITIES } from './model-facts'
import type { AiModel, ModelAbility } from './model-facts'
import { abilityLabel, TAP } from './model-parts'
import type { Translate } from './model-parts'
import { startOf, TEST_MODEL_PARAM } from './test-start'
import { useAbilityTests } from './use-ability-tests'
import type { NoOutcome } from './use-ability-tests'
import { useAiModels, useRefreshModels } from './use-ai-models'

const TEST_LABEL_ID = 'ai-test-model'

function testText(ability: ModelAbility, t: Translate): string {
  return ability === 'chat'
    ? t('aiModels.testsChat', 'Answers a simple question')
    : t('aiModels.testsPictures', 'Says what is in a sample photo')
}

function noOutcomeText(reason: NoOutcome, name: string, t: Translate): string {
  switch (reason) {
    case 'unreachable':
      return t(
        'aiModels.unreachable',
        'Its server is off or cannot be reached. Its functions stay as they were.',
      )
    case 'timeout':
      return t('aiModels.timeout', 'It did not finish in time')
    case 'busy':
      return t(
        'aiModels.busy',
        'It is busy, or its account takes no more requests now. Try again later.',
      )
    case 'secret-unavailable':
      return t('aiModels.secretUnavailable', 'Its key cannot be read: unlock it in System → Secrets.')
    case 'model-refused':
      return t('aiModels.modelRefused', 'The model refused the question')
    case 'not-supported':
      return t('aiModels.notSupported', 'Its service does not take this question')
    case 'no-answer':
      return t('aiModels.emptyAnswer', 'It gave no answer')
    case 'node-reports-it':
      return t('aiModels.nodeSays', 'The machine it runs on says whether it can')
    case 'model-changed':
      return t('aiModels.modelChanged', 'Its settings changed during the test. Test it again.')
    case 'profile-missing':
      return t('aiModels.testGone', '{{name}} is no longer there.', { name })
    case 'hub-silent':
      return t(
        'aiModels.hubSilent',
        'The hub did not answer, so the outcome is not known. Try again.',
      )
    case 'confirm-needed':
    case 'error':
      return t('aiModels.testError', 'The test could not be done')
  }
}

interface TestRow {
  readonly ability: ModelAbility
  readonly state: AiAbilityState | undefined
  readonly phase: 'idle' | 'waiting' | 'running'
  readonly without: NoOutcome | undefined
}

export function ModelTests(): ReactElement {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { state, error, models, refetch } = useAiModels()

  if (state === 'pending' && models.length === 0) {
    return <Skeleton className="h-40 w-full" data-testid="ai-tests-pending" />
  }
  // A list read before stays under a run: one read that failed takes nothing away.
  if (state === 'error' && models.length === 0) {
    return (
      <ErrorBox
        title={t('aiModels.listFailed', 'The models could not be read')}
        message={error ?? t('aiModels.noAnswer', 'The hub did not answer.')}
        onRetry={refetch}
      />
    )
  }
  if (models.length === 0) {
    return (
      <EmptyState
        icon={FlaskConical}
        title={t('aiModels.nothingToTest', 'No model to test')}
        description={t('aiModels.nothingToTestHint', 'Add a model in Profiles first.')}
        action={
          <Button
            size="sm"
            variant="outline"
            className={TAP}
            onClick={() => void navigate('/system/ai?tab=profiles')}
          >
            {t('aiModels.goToProfiles', 'Go to Profiles')}
          </Button>
        }
      />
    )
  }
  return <TestsCard models={models} />
}

function TestsCard({ models }: { readonly models: readonly AiModel[] }): ReactElement {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const confirm = useConfirm()
  const system = useSystem()
  const refresh = useRefreshModels()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const [problem, setProblem] = useState<string | null>(null)
  const wanted = params.get(TEST_MODEL_PARAM)
  // A model that was just added may not be in the list yet: nothing is chosen in its place.
  const model = wanted === null ? models[0] : models.find(({ ref }) => ref === wanted)
  const tests = useAbilityTests(model, refresh)
  const { run, active } = tests

  const name = model?.name ?? ''
  const askOnline = (): Promise<boolean> =>
    confirm({
      title: t('aiModels.onlineTestTitle', 'Test an online model?'),
      message: t(
        'aiModels.onlineTestMessage',
        'The tests use sample text and photos only, never home data. They go to {{where}} and count on its account.',
        { where: model === undefined || model.where === '' ? name : model.where },
      ),
      confirmLabel: t('aiModels.runTest', 'Test'),
      cancelLabel: t('common.cancel', 'Cancel'),
    })
  const testable = MODEL_ABILITIES.filter(
    (ability) => ability !== 'pictures' || model?.nodeSaysPictures !== true,
  )
  const start = (abilities: readonly ModelAbility[]): void => {
    setProblem(null)
    void tests.start(
      abilities.filter((ability) => testable.includes(ability)),
      askOnline,
    )
  }

  // Another tab asked for these tests: once, and not again on a reload.
  const asked = startOf(location.state)
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (asked.length === 0 || model === undefined || started.current === location.key) return
    started.current = location.key
    void navigate({ search: location.search }, { replace: true, state: null })
    start(asked)
  })

  const rows: readonly TestRow[] = MODEL_ABILITIES.map((ability) => ({
    ability,
    state: model?.abilities.find((one) => one.ability === ability),
    phase:
      run.running === ability
        ? 'running'
        : run.queue.includes(ability) && !run.finished.includes(ability)
          ? 'waiting'
          : 'idle',
    without: run.without[ability],
  }))
  const tested = rows.some(({ state }) => state?.test != null)

  const turnOn = async (ability: ModelAbility): Promise<void> => {
    if (model === undefined) return
    setProblem(null)
    const answer = await system.trpcClient.llm.declareAbility
      .mutate({ addonId: model.row.addonId, profileId: model.row.id, ability, on: true })
      .catch(() => null)
    if (answer === null) {
      setProblem(t('aiModels.notSaved', 'Not saved: the hub did not answer. Try again.'))
    } else if (answer.status === 'refused') {
      setProblem(
        answer.reason === 'test-needed'
          ? t('aiModels.testNeeded', '{{ability}} goes on only after its test passes.', {
              ability: abilityLabel(ability, t),
            })
          : noOutcomeText(answer.reason, name, t),
      )
    }
    await refresh()
  }

  const wrong = (row: TestRow): string | null => {
    if (row.phase !== 'idle') return null
    if (row.without !== undefined) {
      // The box above the table already says it.
      return row.without === run.stopped ? null : noOutcomeText(row.without, name, t)
    }
    return row.state?.test?.outcome === 'failed'
      ? t('aiModels.wrongAnswer', 'It answered wrong')
      : null
  }
  const outcome = (row: TestRow): ReactElement | null => {
    if (row.phase === 'running') {
      return (
        <Badge variant="info" icon={<Loader2 className="h-3 w-3 animate-spin" />}>
          {t('aiModels.running', 'Running')}
        </Badge>
      )
    }
    if (row.phase === 'waiting') {
      return <span className="text-foreground-subtle">{t('aiModels.waiting', 'Waiting')}</span>
    }
    const why = wrong(row)
    if (row.without !== undefined) {
      return phone ? (
        <span className="text-warning">{why ?? t('aiModels.noOutcome', 'No outcome')}</span>
      ) : (
        <Badge variant="warning">{t('aiModels.noOutcome', 'No outcome')}</Badge>
      )
    }
    const test = row.state?.test
    if (test?.outcome === 'passed') {
      return <Badge variant="success">{t('aiModels.passed', 'Passed')}</Badge>
    }
    if (test?.outcome === 'failed') {
      return phone ? (
        <span className="text-danger">
          {t('aiModels.failedBecause', 'Failed: {{why}}', { why: (why ?? '').toLowerCase() })}
        </span>
      ) : (
        <Badge variant="danger">{t('aiModels.failed', 'Failed')}</Badge>
      )
    }
    if (phone) return null
    return <span className="text-foreground-subtle">{t('aiModels.toBeTested', 'To test')}</span>
  }
  const act = (row: TestRow): ReactElement | null => {
    if (model === undefined) return null
    const on = row.state !== undefined && row.state.on && row.state.origin !== 'declared'
    if (on) {
      return <span className="text-xs text-foreground-muted">{t('aiModels.isOn', 'On')}</span>
    }
    if (row.phase === 'idle' && testable.includes(row.ability)) {
      if (row.without !== undefined || row.state?.test?.outcome === 'failed') {
        return (
          <Button
            size="xs"
            variant="outline"
            className={TAP}
            disabled={active}
            onClick={() => start([row.ability])}
          >
            {t('aiModels.testAgain', 'Test again')}
          </Button>
        )
      }
      if (row.state !== undefined && mayBeSwitchedOn(row.state)) {
        return (
          <Button size="xs" className={TAP} disabled={active} onClick={() => void turnOn(row.ability)}>
            {t('aiModels.turnOn', 'Turn on')}
          </Button>
        )
      }
    }
    return <span className="text-xs text-foreground-subtle">{t('aiModels.off', 'Off')}</span>
  }

  const order = t('aiModels.testsNotSortable', 'The order the tests run in')
  const test: DataColumn<TestRow> = {
    key: 'test',
    header: t('aiModels.colTest', 'Test'),
    mobile: 'detail',
    nowrap: false,
    notSortableReason: order,
    render: (row) => {
      const why = wrong(row)
      const quiet = row.phase === 'idle' && row.without === undefined && row.state?.test == null
      if (row.ability === 'pictures' && !testable.includes('pictures')) {
        return (
          <span className="text-foreground-muted">
            {t('aiModels.nodeSays', 'The machine it runs on says whether it can')}
          </span>
        )
      }
      if (phone && !quiet) return null
      return (
        <span className="block">
          <span className="text-foreground-muted">{testText(row.ability, t)}</span>
          {!phone && why !== null && (
            <span
              className={`block ${row.without === undefined ? 'text-danger' : 'text-warning'}`}
            >
              {why}
            </span>
          )}
          {!phone && row.without === undefined && row.state?.test != null && (
            <span className="block text-foreground-subtle">
              {formatLocaleDateTime(row.state.test.at, { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          )}
        </span>
      )
    },
  }
  const results: readonly DataColumn<TestRow>[] = [
    {
      key: 'outcome',
      header: t('aiModels.colOutcome', 'Outcome'),
      mobile: 'detail',
      notSortableReason: order,
      render: outcome,
    },
    {
      key: 'time',
      header: t('aiModels.colTime', 'Time'),
      mobile: 'detail',
      align: 'right',
      notSortableReason: order,
      render: (row) => {
        const ms = row.phase === 'idle' && row.without === undefined ? row.state?.test?.ms : undefined
        if (ms === undefined) {
          return phone ? null : <span className="text-foreground-subtle">—</span>
        }
        if (phone && row.state?.test?.outcome === 'failed') return null
        return (
          <span className="tabular-nums text-foreground-muted">
            {t('aiModels.seconds', '{{n}} s', { n: formatLocaleFixed(ms / 1000, 1) })}
          </span>
        )
      },
    },
  ]
  const columns: readonly DataColumn<TestRow>[] = [
    {
      key: 'ability',
      header: t('aiModels.colFunction', 'Function'),
      mobile: 'primary',
      notSortableReason: order,
      render: (row) => (
        <span className="text-sm font-medium">{abilityLabel(row.ability, t)}</span>
      ),
    },
    ...(phone ? [...results, test] : [test, ...results]),
    {
      key: 'on',
      header: t('aiModels.colOn', 'Function on'),
      mobile: 'keep',
      align: 'right',
      notSortableReason: order,
      render: act,
    },
  ]

  return (
    <SectionCard headingId="ai-tests" title={t('aiModels.tests', 'Tests')}>
      <div className={`${SECTION_BODY} space-y-3`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 sm:max-w-sm">
            <Label className="mb-1 block" htmlFor={TEST_LABEL_ID}>
              {t('aiModels.colModel', 'Model')}
            </Label>
            <Select
              id={TEST_LABEL_ID}
              className="max-sm:h-10"
              disabled={active}
              value={model?.ref ?? ''}
              onChange={(e) => {
                setProblem(null)
                const next = new URLSearchParams(params)
                next.set(TEST_MODEL_PARAM, e.target.value)
                setParams(next, { replace: true })
              }}
              options={[
                ...(model === undefined
                  ? [{ value: '', label: t('aiModels.pickOne', 'Choose one') }]
                  : []),
                ...models.map(({ ref, name: label }) => ({ value: ref, label })),
              ]}
            />
          </div>
          {active ? (
            <Button
              size="sm"
              variant="outline"
              className={TAP}
              disabled={tests.stopping}
              onClick={tests.stop}
            >
              {tests.stopping
                ? t('aiModels.stopping', 'Stops after this one')
                : t('aiModels.stop', 'Stop')}
            </Button>
          ) : (
            <Button
              size="sm"
              className={TAP}
              disabled={model === undefined}
              onClick={() => start(testable)}
            >
              <Play className="h-3.5 w-3.5" />
              {tested
                ? t('aiModels.testAllAgain', 'Test all again')
                : t('aiModels.testAll', 'Test all')}
            </Button>
          )}
        </div>
        {!active && run.stopped !== null && (
          <ErrorBox
            title={
              run.stopped === 'unreachable'
                ? t('aiModels.doesNotAnswer', '{{name}} does not answer', { name })
                : t('aiModels.testsStopped', 'The tests stopped')
            }
            message={noOutcomeText(run.stopped, name, t)}
            onRetry={() => start(testable)}
          />
        )}
        {problem !== null && <ErrorBox message={problem} />}
        {active && (
          <Progress
            value={(run.finished.length / run.queue.length) * 100}
            label={t('aiModels.progress', '{{done}} of {{all}} tests', {
              done: run.finished.length,
              all: run.queue.length,
            })}
          />
        )}
        {model !== undefined && (
          <DataTable columns={columns} rows={rows} rowKey={(row) => row.ability} minWidthPx={720} />
        )}
        <p className="text-xs text-foreground-muted">
          {t(
            'aiModels.testsHint',
            'The tests use sample data only and move nothing in the home.',
          )}
        </p>
      </div>
    </SectionCard>
  )
}
