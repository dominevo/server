import { describe, expect, it } from 'vitest'
import { createSmbRuntime, prepareSmbWorker, type SmbPrepareState } from '../reach/smb-prepare.js'
import { silentLogger } from './hub-fixture.js'

interface Rig {
  readonly states: SmbPrepareState[]
  readonly installs: string[]
}

function rig(options: {
  python?: string | null
  install?: Error
  importOk?: boolean
  pythonDir?: string | null
}) {
  const seen: Rig = { states: [], installs: [] }
  const deps = {
    ensurePython: async () => (options.python === undefined ? '/py/bin/python3' : options.python),
    installPythonRequirements: async (file: string) => {
      seen.installs.push(file)
      if (options.install) throw options.install
    },
  }
  return {
    seen,
    run: () =>
      prepareSmbWorker({
        deps,
        logger: silentLogger(),
        pythonDir: options.pythonDir === undefined ? '/pkg/python' : options.pythonDir,
        runPython: async () => ({
          ok: options.importOk !== false,
          output: 'ImportError: no smbclient',
        }),
        onState: (state) => seen.states.push(state),
      }),
  }
}

describe('preparing the SMB client', () => {
  it('goes preparing then ready, installing the shipped requirements', async () => {
    const { seen, run } = rig({})
    expect(await run()).toEqual({ state: 'ready', detail: '' })
    expect(seen.states.map((s) => s.state)).toEqual(['preparing', 'ready'])
    expect(seen.installs).toEqual(['/pkg/python/requirements-smb.txt'])
  })

  it('no interpreter for the platform: unavailable, by name', async () => {
    const { run } = rig({ python: null })
    expect(await run()).toMatchObject({
      state: 'unavailable',
      detail: expect.stringContaining('no embedded Python'),
    })
  })

  it('a pip failure is unavailable with its cause, never a throw', async () => {
    const { run } = rig({ install: new Error('network down') })
    expect(await run()).toMatchObject({
      state: 'unavailable',
      detail: expect.stringContaining('network down'),
    })
  })

  it('an import that fails is unavailable with the import error', async () => {
    const { run } = rig({ importOk: false })
    expect(await run()).toMatchObject({
      state: 'unavailable',
      detail: expect.stringContaining('ImportError'),
    })
  })

  it('a missing script is unavailable and installs nothing', async () => {
    const { seen, run } = rig({ pythonDir: null })
    expect(await run()).toMatchObject({ state: 'unavailable' })
    expect(seen.installs).toEqual([])
  })
})

describe('the SMB runtime', () => {
  it('advertises preparing before it starts, then registers the interpreter once ready', async () => {
    const ready: (string | null)[] = []
    const { seen } = rig({})
    const runtime = createSmbRuntime({
      prepare: {
        deps: {
          ensurePython: async () => '/py/bin/python3',
          installPythonRequirements: async () => undefined,
        },
        logger: silentLogger(),
        pythonDir: '/pkg/python',
        runPython: async () => ({ ok: true, output: '' }),
      },
      onReady: (python) => ready.push(python),
    })
    expect(runtime.advert()).toMatchObject({
      protocol: 'smb',
      client: 'python',
      state: 'preparing',
    })
    await runtime.start()
    expect(runtime.advert().state).toBe('ready')
    expect(ready.at(-1)).toBe('/py/bin/python3')
    expect(seen.states).toEqual([])
  })

  it('a failed preparation unregisters (onReady null) and can be started again', async () => {
    const ready: (string | null)[] = []
    let fail = true
    const runtime = createSmbRuntime({
      prepare: {
        deps: {
          ensurePython: async () => '/py/bin/python3',
          installPythonRequirements: async () => {
            if (fail) throw new Error('offline')
          },
        },
        logger: silentLogger(),
        pythonDir: '/pkg/python',
        runPython: async () => ({ ok: true, output: '' }),
      },
      onReady: (python) => ready.push(python),
    })
    await runtime.start()
    expect(runtime.advert().state).toBe('unavailable')
    expect(ready.at(-1)).toBeNull()
    fail = false
    await runtime.start()
    expect(runtime.advert().state).toBe('ready')
  })

  it('retry leaves a ready or preparing backend alone and restarts only an unavailable one', async () => {
    const ready: (string | null)[] = []
    let installs = 0
    let fail = true
    const runtime = createSmbRuntime({
      prepare: {
        deps: {
          ensurePython: async () => '/py/bin/python3',
          installPythonRequirements: async () => {
            installs += 1
            if (fail) throw new Error('offline')
          },
        },
        logger: silentLogger(),
        pythonDir: '/pkg/python',
        runPython: async () => ({ ok: true, output: '' }),
      },
      onReady: (python) => ready.push(python),
    })
    await runtime.retry() // still preparing (never started): no-op
    expect(installs).toBe(0)
    await runtime.start()
    expect(runtime.advert().state).toBe('unavailable')
    fail = false
    await runtime.retry() // unavailable: restarts
    expect(runtime.advert().state).toBe('ready')
    expect(installs).toBe(2)
    const before = ready.length
    await runtime.retry() // ready: must not unregister or reinstall
    expect(installs).toBe(2)
    expect(ready.length).toBe(before)
    expect(runtime.advert().state).toBe('ready')
  })
})
