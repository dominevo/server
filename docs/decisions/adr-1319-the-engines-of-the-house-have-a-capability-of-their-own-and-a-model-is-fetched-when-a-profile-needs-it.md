---
id: D1319
title: The engines of the house have a capability of their own, and a model is fetched when a profile needs it
status: accepted
date: 2026-12-29
applies-to:
  - packages/types/src/capabilities/ai-engine-model.ts
  - packages/types/src/capabilities/ai-engines.cap.ts
  - packages/types/src/capabilities/ai-engine-runtime.cap.ts
  - packages/addon-ai/src/engines/engines-provider.ts
  - packages/addon-ai/src/engines/model-preparer.ts
  - packages/addon-ai/src/engines/node-catalog.ts
  - packages/addon-ai/src/runtime/build-fit.ts
  - packages/addon-ai/src/runtime/model-preparations.ts
  - packages/addon-ai/src/runtime/ensure-engine-binary.ts
---

## Context

`llm` did two jobs. It asked models for text, and it managed the engines that run
them at home: the list of models, their files on each node, starting and stopping.
A caller that generates needs none of the second half, and an engine that makes
something other than text has no place in a language model capability.

A model at home also had to be installed by hand. A profile could be saved and
switched on with no model behind it, and its first use failed with "not installed":
a sentence that asks an administrator for something the hub can do itself.

## Decision

1. **`ai-engines` manages, `llm` asks.** `ai-engines` is a singleton on the hub, for
   administrators only: the catalogue per node, the nodes, their files, resolving a
   reference, install, remove, and status, start and stop. The executor on each
   node, once named after language models, is `ai-engine-runtime`.
2. **The catalogue is a list of builds, judged per node.** A model has abilities and
   builds; a build names its engine, platform, accelerator and files with size and
   sha256. For a node each build carries `fit`, with a typed reason when it does not
   run there, and `speed`.
3. **What nobody measured is absent, and an unknown never refuses.** `speed` is `null`
   and `minRamBytes` is missing until somebody measures them. Memory is then judged on
   what is certain, files larger than the memory available now cannot be loaded, and
   `fit.unknown` lists what could not be judged. A node that does not answer is
   `not-reachable`, never an empty list.
4. **One recommendation per ability and node,** from one function: the largest model
   that fits and whose files take at most half of the memory available now; when none
   is that small, the smallest that fits.
5. **Saving a profile fetches its model.** Creating, changing or enabling a profile that
   runs at home starts the download of its engine and model on its node, in the
   background. The save does not wait.
6. **Using a missing model fetches it too,** and the use is answered at once with a
   reason of its own: `preparing` from `llm`, `model-preparing` from `ai-assist`, with
   how far the download is.
7. **The node owns the rules of a download.** One per model however many ask. Fit is
   judged before anything is fetched. A file gets its name only after its sha256 is
   checked. After a failure a use waits, from one minute doubling to one hour, before
   it tries again; a save or an explicit install tries at once. After a file that was
   not the pinned one no use tries again, because the same address serves the same file.
   A download leaves the free space limit of the node's models folder (amended by D1322).
   The node downloads the files itself; the hub never sends them.
8. **Removing a model in use needs a confirmation.** The first answer names the enabled
   profiles that run on it and removes nothing. Once removed it is fetched again only
   when one of those profiles is saved or used, not when the hub starts.

## Consequences

- A client that called the nine methods on `llm` calls them on `ai-engines`. Nothing
  answers under the old names. The four reads among them are now for administrators.
- `ai-engines` takes the node as `targetNodeId`. A field named `nodeId` is a route pin:
  the router takes it away and sends the call to that node, where this capability does
  not exist.
- A caller must expect "not yet" from a model at home. It is not a failure of the
  model, and an automatic choice passes to the next model meanwhile.
- Each node that runs a model needs internet access to fetch its engine and its models.
  Without it the preparation fails with the reason `engine` when the engine is missing, else
  `network` or `http`, and waits like any other failure. A model file put in the models folder of the node by hand is used.
- Saving a profile can use gigabytes of the line and of the disk of a node without
  another question.
- A model whose files have no pinned digest, one that an administrator named, is
  checked only for having arrived whole.
- Memory is judged as it is now. A model that fits may be refused later on a busier
  node, but one already installed is never judged again.
- The projector of a model that sees pictures is stored under a name of its own. The
  built-in models shared one file name, so the second one installed used the projector
  of the first. A projector stored under the old name is renamed when its size and
  sha256 are the pinned ones, and fetched otherwise.
- Fit counts the memory of the running engine as available, because one engine runs on a
  node and it is stopped before the next one starts.
- A node that has not been updated yet cannot be asked. It is told apart from one that is
  out of reach by the capability it still has.

## Alternatives rejected

- **Keeping the old names beside the new ones.** Two paths to one engine, and the second
  would outlive its callers.
- **Waiting for the download inside the call.** A model of several gigabytes takes longer
  than every bound a caller has, so the person would read a timeout.
- **The hub passing the files on to a node that is cut off.** The archive of a model is
  built and hashed in the memory of the hub, and one of several gigabytes does not fit
  there. Detection models, which are small, still travel that way, up to 1 GiB.
- **A guessed memory figure.** It would refuse models that run, or allow ones that do not,
  and read as if somebody had measured it.

## Enforcement

- `packages/addon-ai/src/__tests__/`: `build-fit`, `node-catalog`, `model-preparations`,
  `model-preparer`, `model-preparing` and `engines-provider` specs, one per rule above.
- `server/backend/src/__tests__/cap-routers/ai-engines.router.spec.ts`: administrators
  only, and the target node reaches the provider.
