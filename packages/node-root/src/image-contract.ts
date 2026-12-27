/**
 * image-contract — is the IMMUTABLE shell this node runs in (the Docker image, the desktop app)
 * older than the newest one RELEASED?
 *
 * ## The failure this exists for (2026-08-02)
 *
 * The hub ran a 13-day-old image from a repository that had been renamed and received no builds,
 * while `runningVersion` was current: `applyServerUpdate` swaps the data root and NEVER touches the
 * image. Every surface said "up to date"; nothing compared the image.
 *
 * ## What is compared (planning#1678)
 *
 * The product version the shell declares (`DOMINEVO_PRODUCT_VERSION`, set when the image or the app
 * is built) against the product version of the newest release. Never npm's `@dominevo/server`
 * version: it is another scale (D943) and moves many times between two images, so comparing the
 * baked server with it called every image behind, for ever, with nothing newer to install.
 *
 * An image built before the product version existed declares none. Its baked server closure (the
 * seed) is still a fact: older than the server baked into the newest release proves the image is
 * older too. Anything else proves nothing, and the verdict is `unknown`, never `in-sync`.
 *
 * Zero-dep (bundled next to the starter); the shape it returns is `ImageContractSchema` in
 * `@dominevo/types` (type-only import).
 */
import type { ImageContract } from '@dominevo/types'
import type { ImageRelease } from './image-release.js'
import { compareSemver } from './semver-compare.js'

export interface ImageContractInputs {
  /** The product version the shell declares; `null` when it declares none. */
  readonly imageVersion: string | null
  /** Baked seed closure version (null in a dev workspace). */
  readonly seedVersion: string | null
  /** The newest released image; `null` while nobody could read it. */
  readonly release: ImageRelease | null
}

/** `major.minor` of a version string, for the series comparison. */
function releaseSeries(version: string): string {
  return version.split('.').slice(0, 2).join('.')
}

/**
 * Pure verdict — see the module docblock for the semantics. Computed by
 * `RootUpdateService.getServerPackageStatus` on every node role and rendered by the Cluster page.
 */
export function assessImageContract(inputs: ImageContractInputs): ImageContract {
  const { imageVersion, seedVersion, release } = inputs
  const facts = {
    seedVersion,
    imageVersion,
    contractVersion: release?.version ?? null,
    contractSource: release === null ? null : ('registry' as const),
  }
  if (release === null) {
    return {
      ...facts,
      state: 'unknown',
      message: 'The newest released image is not known yet. Run a server-update check to read it.',
    }
  }
  if (imageVersion === null) {
    const older =
      seedVersion !== null &&
      release.serverVersion !== null &&
      compareSemver(seedVersion, release.serverVersion) < 0
    return older
      ? {
          ...facts,
          state: 'behind-series',
          message:
            `This image does not say its version, and its baked server ${seedVersion} is older than ` +
            `the ${release.serverVersion} of image ${release.version}. ${REPLACE}`,
        }
      : {
          ...facts,
          state: 'unknown',
          message:
            `The version of this node's image or app is not known, so it cannot be compared with ` +
            `the newest release ${release.version}.`,
        }
  }
  const order = compareSemver(imageVersion, release.version)
  if (order === 0) {
    return {
      ...facts,
      state: 'in-sync',
      message: `This node runs image ${imageVersion}, the newest release.`,
    }
  }
  if (order > 0) {
    return {
      ...facts,
      state: 'ahead',
      message: `This node runs image ${imageVersion}, newer than the newest release ${release.version}.`,
    }
  }
  return {
    ...facts,
    state:
      releaseSeries(imageVersion) === releaseSeries(release.version)
        ? 'behind-patch'
        : 'behind-series',
    message: `This node runs image ${imageVersion}; ${release.version} is released. ${REPLACE}`,
  }
}

const REPLACE =
  'Updating the server keeps the code current but never replaces the image: recreate the container ' +
  'from the new one, or update the app.'
