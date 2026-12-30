/** The ways to a provider have no code for "not of this camera"; their words are held here. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { NOT_BOUND_WORDS } from '../clip-refusals.js'

const ROOT = join(__dirname, '../../../../../..')
const DISPATCH = 'server/backend/src/api/trpc/device-collection-dispatch.ts'
const KERNEL = 'packages/system/src/kernel/moleculer'

it('each of them is still what its source says', () => {
  const [isNotBound, noService, noNative, notRegistered] = NOT_BOUND_WORDS
  const says = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
  expect(says(DISPATCH)).toContain(isNotBound)
  expect(says(DISPATCH)).toContain(notRegistered)
  expect(says(`${KERNEL}/trpc-links.ts`)).toContain(noService)
  expect(says(`${KERNEL}/device-cap-proxy.ts`)).toContain(noNative)
})
