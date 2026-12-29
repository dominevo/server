/**
 * The dashboards stand-in of `ui:shots` is loaded by EVERY route of the admin UI, so the dashboard of the
 * design catalogue, which throws while a widget has no name or no sample, is built only for the address that
 * shows it (planning#1719). The real file runs here with everything it imports replaced.
 */
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const PORT = path.resolve(import.meta.dirname, '../ui/shots/harness/stubs/dashboards-port.ts')

const EVERYTHING = `
  const port = {
    as: () => port,
    create: async () => ({ status: 'saved', dashboard: { id: 'one' } }),
    share: async () => undefined,
    list: async () => 'the list',
  }
  module.exports = {
    createFakePort: () => port,
    dashboardEntries: () => [],
    catalogueHome: () => { throw new Error('"new-widget" has no sample') },
  }`

async function listAt(search: string): Promise<unknown> {
  const { outputFiles } = await build({
    entryPoints: [PORT],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'stub',
    logLevel: 'silent',
    plugins: [
      {
        name: 'everything-it-imports',
        setup: ({ onResolve, onLoad }) => {
          onResolve({ filter: /.*/ }, ({ kind }) =>
            kind === 'entry-point' ? null : { path: 'everything', namespace: 'stand-in' },
          )
          onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({ contents: EVERYTHING }))
        },
      },
    ],
  })
  const code = outputFiles[0]?.text ?? ''
  const context = { window: { location: { search } }, URLSearchParams }
  return runInNewContext(`${code}\nstub.appPort.list()`, context)
}

it('loads on every route while a widget of the catalogue has no sample', async () => {
  await expect(listAt('')).resolves.toBe('the list')
  await expect(listAt('?dashboards=large')).resolves.toBe('the list')
})

it('says what is missing on the dashboard of the catalogue', async () => {
  await expect(listAt('?dashboards=catalogue')).rejects.toThrow('"new-widget" has no sample')
})
