/**
 * The built-in models a node can run itself (`ManagedModel`): what each can do, its licence, and one
 * build per engine and platform with its pinned files (Hugging Face LFS `oid`, which IS the sha256).
 *
 * `entry` is the same model in the shape of the shared download plane: the relay from the hub to a
 * node without internet (`model-distributor`) carries that. It is derived, never written by hand.
 *
 * ## No memory figure
 *
 * `minRamBytes` is absent on every build: the numbers this list used to carry were estimates, and a
 * figure nobody measured is not one. The fit of a model with no figure is judged on the size of its
 * files (`build-fit.ts`).
 *
 * ## This list is not the boundary of what can run
 *
 * Anything on Hugging Face is installable through `aiEngines.resolveModelRef` + `installModel`
 * without a code change ({@link ./hf-ref.ts}). An entry here buys a pinned digest nobody has to
 * re-verify, a `contextSizeDefault`, and a place in the recommendation.
 */
import { createHash } from 'node:crypto'
import * as path from 'node:path'
import type {
  ManagedModel,
  ManagedModelFile,
  ManagedModelRef,
  ModelCatalogEntry,
  ModelExtraFile,
  ModelLicense,
} from '@dominevo/types'
import {
  LLAMA_32_COMMUNITY,
  QWEN_APACHE,
  QWEN_VL_APACHE,
  QWEN36_APACHE,
} from './llm-model-licenses.js'
import { projectorFilename } from './mmproj.js'

export interface LlmManagedModel {
  readonly meta: ManagedModel
  readonly entry: ModelCatalogEntry
}

interface PinnedFile {
  readonly url: string
  readonly sizeBytes: number
  readonly sha256: string
}

interface GgufModel {
  readonly id: string
  readonly label: string
  readonly family: string
  readonly quantization: string
  readonly contextSizeDefault: number
  readonly license: ModelLicense
  readonly weights: PinnedFile
  /** The second file of a model that sees pictures. */
  readonly projector?: PinnedFile
}

/** A GGUF is the same files wherever the text engine runs. */
const GGUF_TARGETS = [
  { platform: 'darwin/arm64', accelerator: 'apple' },
  { platform: 'linux/x64', accelerator: 'cpu' },
] as const

function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024))
}

function filesOf({ weights, projector }: GgufModel): ManagedModelFile[] {
  const name = fileNameOf(weights.url)
  const main: ManagedModelFile = { role: 'model', filename: name, ...weights }
  if (projector === undefined) return [main]
  const filename = projectorFilename(name, fileNameOf(projector.url))
  return [main, { role: 'projector', filename, ...projector }]
}

function ggufModel(model: GgufModel): LlmManagedModel {
  const { id, label, family, quantization, contextSizeDefault, license, weights } = model
  const files = filesOf(model)
  const extraFiles = files
    .slice(1)
    .map(({ url, filename, sizeBytes }) => ({ url, filename, sizeMB: mb(sizeBytes) }))
  return {
    meta: {
      id,
      label,
      family,
      abilities: extraFiles.length === 0 ? ['chat'] : ['chat', 'pictures'],
      languages: null,
      license,
      builds: GGUF_TARGETS.map(({ platform, accelerator }) => ({
        id: `${id}@${platform}`,
        engine: 'llama-cpp',
        platform,
        accelerator,
        quantization,
        files,
        contextSizeDefault,
      })),
    },
    entry: {
      id,
      name: label,
      description: `${family} · ${quantization}${extraFiles.length > 0 ? ' · +mmproj' : ''}`,
      formats: { gguf: { url: weights.url, sizeMB: mb(weights.sizeBytes) } },
      // Required by the download plane, without meaning for a GGUF.
      inputSize: { width: 0, height: 0 },
      labels: [],
      license,
      ...(extraFiles.length > 0 ? { extraFiles } : {}),
    },
  }
}

const QWEN = ggufModel({
  id: 'llm-qwen2.5-1.5b-instruct-q4',
  label: 'Qwen2.5 1.5B Instruct',
  family: 'qwen2.5',
  quantization: 'Q4_K_M',
  contextSizeDefault: 4096,
  license: QWEN_APACHE,
  weights: {
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    sizeBytes: 1_117_320_736,
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
  },
})

const LLAMA = ggufModel({
  id: 'llm-llama3.2-3b-instruct-q4',
  label: 'Llama 3.2 3B Instruct',
  family: 'llama3.2',
  quantization: 'Q4_K_M',
  contextSizeDefault: 4096,
  license: LLAMA_32_COMMUNITY,
  weights: {
    url: 'https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf',
    sizeBytes: 2_019_377_696,
    sha256: '6c1a2b41161032677be168d354123594c0e6e67d2b9227c84f296ad037c728ff',
  },
})

const QWEN3VL2B_MODEL_BYTES = 1_107_410_624
const QWEN3VL2B_MMPROJ_BYTES = 819_395_232
const QWEN3VL2B_BASE = 'https://huggingface.co/unsloth/Qwen3-VL-2B-Instruct-GGUF/resolve/main'
const QWEN3VL2B_MMPROJ_URL = `${QWEN3VL2B_BASE}/mmproj-F16.gguf`
const QWEN3VL2B_URL = `${QWEN3VL2B_BASE}/Qwen3-VL-2B-Instruct-Q4_K_M.gguf`

/**
 * The light vision tier the operator asked for by weight class (~2 GB all in):
 * same Qwen3-VL family as the LM Studio 8B profile already in daily use, so
 * prompts and behaviour carry over — at a tenth of the 35B's disk. This is the sensible default
 * for the NC confirm gates and summary judges.
 */
const QWEN3VL_2B = ggufModel({
  id: 'llm-qwen3-vl-2b-instruct-q4',
  label: 'Qwen3-VL 2B Instruct (vision, light)',
  family: 'qwen3-vl',
  quantization: 'Q4_K_M',
  contextSizeDefault: 8192,
  license: QWEN_VL_APACHE,
  weights: {
    url: QWEN3VL2B_URL,
    sizeBytes: QWEN3VL2B_MODEL_BYTES,
    sha256: '858fcf2a39dc73b26dd86592cb0a5f949b59d1edb365d1dea98e46b02e955e56',
  },
  projector: {
    url: QWEN3VL2B_MMPROJ_URL,
    sizeBytes: QWEN3VL2B_MMPROJ_BYTES,
    sha256: 'cd5a851d3928697fa1bd76d459d2cc409b6cf40c9d9682b2f5c8e7c6a9f9630f',
  },
})

const QWEN3VL4B_MODEL_BYTES = 2_497_282_336
const QWEN3VL4B_MMPROJ_BYTES = 836_180_640
const QWEN3VL4B_BASE = 'https://huggingface.co/unsloth/Qwen3-VL-4B-Instruct-GGUF/resolve/main'
const QWEN3VL4B_MMPROJ_URL = `${QWEN3VL4B_BASE}/mmproj-F16.gguf`
const QWEN3VL4B_URL = `${QWEN3VL4B_BASE}/Qwen3-VL-4B-Instruct-Q4_K_M.gguf`

/**
 * The middle rung. It exists because the catalogue used to jump from 2B to a
 * 35B MoE, and the operator was running an 8B through an EXTERNAL LM Studio
 * endpoint precisely because nothing in between was offered here — the gap was
 * pushing the work outside the addon that is supposed to own it.
 *
 * At ~3.3 GB all in, this is also the only tier above 2B that a small
 * mini-PC-class node can hold, so the ladder is now 2B → 4B → 8B rather than
 * 2B → nothing.
 *
 * Same `qwen3vl_merger` projector as the 2B and the 8B: one prompt set and one
 * download shape cover all three. That is the reason this family was chosen
 * over its neighbours, not a benchmark — Gemma 4 and GLM-4.6V each want a
 * projector this addon has never exercised, for no verified gain at this size.
 */
const QWEN3VL_4B = ggufModel({
  id: 'llm-qwen3-vl-4b-instruct-q4',
  label: 'Qwen3-VL 4B Instruct (vision)',
  family: 'qwen3-vl',
  quantization: 'Q4_K_M',
  contextSizeDefault: 8192,
  license: QWEN_VL_APACHE,
  weights: {
    url: QWEN3VL4B_URL,
    sizeBytes: QWEN3VL4B_MODEL_BYTES,
    sha256: 'd4dcd426bfba75752a312b266b80fec8136fbaca13c62d93b7ac41fa67f0492b',
  },
  projector: {
    url: QWEN3VL4B_MMPROJ_URL,
    sizeBytes: QWEN3VL4B_MMPROJ_BYTES,
    sha256: '1b9f4e92f0fbda14d7d7b58baed86039b8a980fe503d9d6a9393f25c0028f1fc',
  },
})

const QWEN3VL8B_MODEL_BYTES = 5_027_785_568
const QWEN3VL8B_MMPROJ_BYTES = 1_159_030_336
const QWEN3VL8B_BASE = 'https://huggingface.co/unsloth/Qwen3-VL-8B-Instruct-GGUF/resolve/main'
const QWEN3VL8B_MMPROJ_URL = `${QWEN3VL8B_BASE}/mmproj-F16.gguf`
const QWEN3VL8B_URL = `${QWEN3VL8B_BASE}/Qwen3-VL-8B-Instruct-Q4_K_M.gguf`

/**
 * The tier the operator already trusts, brought in-house.
 *
 * This is the same weight class as the `qwen/qwen3-vl-8b` served by an external
 * LM Studio endpoint on the Mac: as a `managed-local` profile the addon owns
 * the runtime and `nodePin` puts the INFERENCE on that node, instead of the hub
 * calling out over HTTP to a process nobody here supervises.
 *
 * Its files are ~6.2 GB: a real bite on a 16 GB machine shared with the rest of
 * Dominevo, which is why the 4B above exists rather than this being the only
 * new rung.
 */
const QWEN3VL_8B = ggufModel({
  id: 'llm-qwen3-vl-8b-instruct-q4',
  label: 'Qwen3-VL 8B Instruct (vision)',
  family: 'qwen3-vl',
  quantization: 'Q4_K_M',
  contextSizeDefault: 8192,
  license: QWEN_VL_APACHE,
  weights: {
    url: QWEN3VL8B_URL,
    sizeBytes: QWEN3VL8B_MODEL_BYTES,
    sha256: '108e7ff92b78eefd3db4741885104acba514255c11b617d3c7b197a5f46efe89',
  },
  projector: {
    url: QWEN3VL8B_MMPROJ_URL,
    sizeBytes: QWEN3VL8B_MMPROJ_BYTES,
    sha256: 'd406d03ebabefdef86a2c86bf0c1b65f9e046f7a81c218f25de4931b46a07fc4',
  },
})

const QWEN36_MODEL_BYTES = 22_134_528_992
const QWEN36_MMPROJ_BYTES = 899_283_680
const QWEN36_BASE = 'https://huggingface.co/unsloth/Qwen3.6-35B-A3B-GGUF/resolve/main'
const QWEN36_MMPROJ_URL = `${QWEN36_BASE}/mmproj-F16.gguf`
const QWEN36_URL = `${QWEN36_BASE}/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf`

/**
 * The big tier. A 35B MoE with 3B active — it answers at a useful speed for
 * its size, which is why it is worth 23 GB of disk, but only on a node that
 * can hold it: its files are almost four times the largest other entry here.
 *
 * `UD-Q4_K_M`, not `Q4_K_M`: this repo publishes 24 quantizations and NONE of
 * them is a plain `Q4_K_M` (they are Unsloth Dynamic). That is the same trap
 * `hf-ref.ts` refuses to walk into on the operator's behalf, and the reason
 * this entry names a file rather than a family.
 *
 * The `qwen3_5_moe` architecture landed in llama.cpp in 2026-02/03, well
 * before the pinned text engine (b10025, 2026-07-15), so the text
 * path is supported by the binary we ship.
 */
const QWEN36_35B = ggufModel({
  id: 'llm-qwen3.6-35b-a3b-ud-q4',
  label: 'Qwen3.6 35B-A3B (vision)',
  family: 'qwen3.6',
  quantization: 'UD-Q4_K_M',
  contextSizeDefault: 32768,
  license: QWEN36_APACHE,
  weights: {
    url: QWEN36_URL,
    sizeBytes: QWEN36_MODEL_BYTES,
    sha256: 'ac0e2c1189e055faa36eff361580e79c5bd6f8e76bffb4ce547f167d53e31a61',
  },
  projector: {
    url: QWEN36_MMPROJ_URL,
    sizeBytes: QWEN36_MMPROJ_BYTES,
    sha256: '8971ee4f331ff0a4c609374f32984b3d4e6dc086c0aa35f1d637fad1829e887f',
  },
})

export const LLM_MODEL_CATALOG: readonly LlmManagedModel[] = [
  QWEN,
  LLAMA,
  QWEN3VL_2B,
  QWEN3VL_4B,
  QWEN3VL_8B,
  QWEN36_35B,
]

export function catalogById(id: string): LlmManagedModel | null {
  return LLM_MODEL_CATALOG.find((m) => m.meta.id === id) ?? null
}

/** The last part of an address, exactly as the shared download plane names the file. */
export function fileNameOf(url: string): string {
  return url.slice(url.lastIndexOf('/') + 1)
}

/** The name an extra file of a custom model is kept under, whatever its reference stored. */
export function extraFilenameOf(weightsUrl: string, stored: string): string {
  return projectorFilename(fileNameOf(weightsUrl), path.basename(stored))
}

export interface RefResolution {
  readonly entry: ModelCatalogEntry
  readonly localPathOverride?: string
}

/** url/path refs → a synthesized ModelCatalogEntry so the SAME download plane
 *  serves custom models. `path` refs skip download (localPathOverride). */
export function entryForRef(ref: ManagedModelRef): RefResolution | null {
  if (ref.kind === 'catalog') {
    const model = catalogById(ref.catalogId)
    return model === null ? null : { entry: model.entry }
  }
  if (ref.kind === 'url') {
    const id = `llm-custom-${createHash('sha1').update(ref.url).digest('hex').slice(0, 12)}`
    // `extraFiles` on the ref is the whole reason a custom VISION model works:
    // without it the mmproj never lands and llama-server starts blind. Shards
    // ride the same list — for a split GGUF, `url` is shard 1 and the rest are
    // extras, which is exactly what llama.cpp expects to find beside it.
    const extraFiles: readonly ModelExtraFile[] = (ref.extraFiles ?? []).map((f) => ({
      url: f.url,
      filename: extraFilenameOf(ref.url, f.filename),
      sizeMB: mb(f.sizeBytes),
    }))
    return {
      entry: {
        id,
        name: ref.label ?? id,
        description: 'custom GGUF',
        formats: {
          gguf: { url: ref.url, sizeMB: ref.sizeBytes === undefined ? 0 : mb(ref.sizeBytes) },
        },
        inputSize: { width: 0, height: 0 },
        labels: [],
        ...(extraFiles.length > 0 ? { extraFiles } : {}),
      },
    }
  }
  // path
  const id = `llm-path-${createHash('sha1').update(ref.path).digest('hex').slice(0, 12)}`
  return {
    entry: {
      id,
      name: id,
      description: 'pre-provisioned GGUF',
      formats: { gguf: { url: '', sizeMB: 0 } },
      inputSize: { width: 0, height: 0 },
      labels: [],
    },
    localPathOverride: ref.path,
  }
}
