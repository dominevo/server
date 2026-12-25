/**
 * `@dominevo/types/testing` — test doubles for addon authors, and the
 * contract examples an app is compared with. Kept off the
 * root entry: it pulls the tRPC client, which no runtime consumer of the
 * package needs.
 */
export {
  fakeAddonContext,
  type FakeAddonContextOptions,
  type FakeSettings,
} from './addon/fake-addon-context.js'
export { appRulesContractFixture } from './capabilities/__tests__/fixtures/app-rules-contract.js'
