/**
 * `support_network_doctor`: the three container-network findings behind most
 * "the app cannot reach my hub / my GPU is unused / nothing is discovered"
 * reports, and ONE compose change that fixes them, handed as a diff.
 *
 *  - the hub advertises only a bridge (container) address;
 *  - a GPU is detected but no render node reaches the container;
 *  - discovery found nothing (the assistant passes the count it saw: a scan is
 *    a mutation on the hub, never run from a read).
 *
 * Read-only. The assistant cannot edit the host's compose file: it hands the
 * diff and the person applies it.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { integratedGpuOfUnits, unitsOfSlots } from '@dominevo/types'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import {
  AddressBookSchema,
  NETWORK_DOCS_BRIDGE,
  NETWORK_DOCS_URL,
  bridgeOnly,
} from './network-addresses.js'
import { readQuery, withHub, type NoSessionResult, type Read } from './ops-hub.js'
import { proposeComposeChanges, type ComposeProposal } from './setup-compose-proposal.js'
import { intelVariantForName } from './image-variants.js'
import { text } from './tool-result.js'

export const NETWORK_DOCTOR_TOOL = 'support_network_doctor'

const HardwareSchema = z.looseObject({
  gpu: z.looseObject({ type: z.string(), name: z.string() }).nullable(),
})
const InferenceDevicesSchema = z.looseObject({
  reachable: z.boolean(),
  devices: z.array(z.looseObject({ key: z.string(), available: z.boolean() })),
})

export type FindingId = 'bridge-only-address' | 'gpu-without-render-node' | 'discovery-found-zero'
export type FindingState = 'found' | 'clear' | 'unknown'

export interface NetworkFinding {
  readonly id: FindingId
  readonly state: FindingState
  readonly detail: string
  readonly docs: string
}

export interface NetworkDoctorInputs {
  readonly addresses: Read<z.infer<typeof AddressBookSchema>>
  readonly hardware: Read<z.infer<typeof HardwareSchema>>
  readonly devices: Read<z.infer<typeof InferenceDevicesSchema>>
  readonly discoveryFound: number | undefined
}

/**
 * The inference device key an iGPU shows when the render node reached the
 * container (the vocabulary of `support-accelerator.ts`: Intel `openvino:gpu`,
 * AMD `onnx:webgpu`). Other vendors reach the container another way (NVIDIA
 * runtime, Apple native) and are never judged here.
 */
const RENDER_NODE_DEVICE_KEY: Readonly<Record<string, string>> = {
  intel: 'openvino:gpu',
  amd: 'onnx:webgpu',
}

/** Pure: the findings from what was read. A failed read is `unknown` with its reason, never `clear` (D315). */
export function networkFindings(input: NetworkDoctorInputs): readonly NetworkFinding[] {
  const out: NetworkFinding[] = []
  const bridge = input.addresses.ok ? bridgeOnly(input.addresses.value) : null
  out.push(
    !input.addresses.ok
      ? {
          id: 'bridge-only-address',
          state: 'unknown',
          detail: `the address palette was not read: ${input.addresses.reason}`,
          docs: NETWORK_DOCS_BRIDGE,
        }
      : {
          id: 'bridge-only-address',
          state: bridge === true ? 'found' : 'clear',
          detail:
            bridge === true
              ? 'every detected address is a container (bridge) address: nothing outside the container can reach the hub on it'
              : 'the hub detects at least one address that is not a container bridge',
          docs: NETWORK_DOCS_BRIDGE,
        },
  )
  if (!input.hardware.ok || !input.devices.ok) {
    const why = !input.hardware.ok
      ? input.hardware.reason
      : !input.devices.ok
        ? input.devices.reason
        : ''
    out.push({
      id: 'gpu-without-render-node',
      state: 'unknown',
      detail: `the GPU was not read: ${why}`,
      docs: NETWORK_DOCS_URL,
    })
  } else if (!input.devices.value.reachable) {
    out.push({
      id: 'gpu-without-render-node',
      state: 'unknown',
      detail: 'the node was unreachable when its inference devices were probed',
      docs: NETWORK_DOCS_URL,
    })
  } else {
    const gpu = integratedGpuOfUnits(unitsOfSlots(input.hardware.value))
    const key = gpu === null ? undefined : RENDER_NODE_DEVICE_KEY[gpu.type]
    const offered =
      key !== undefined && input.devices.value.devices.some((d) => d.available && d.key === key)
    out.push(
      gpu !== null && key !== undefined && !offered
        ? {
            id: 'gpu-without-render-node',
            state: 'found',
            detail: `${gpu.name} is detected but the node does not offer ${key}: the render node (/dev/dri) is not mapped into the container`,
            docs: NETWORK_DOCS_URL,
          }
        : {
            id: 'gpu-without-render-node',
            state: 'clear',
            detail:
              gpu === null
                ? 'no GPU detected'
                : key === undefined
                  ? `${gpu.name} (${gpu.type}) does not reach the container through /dev/dri: not judged here`
                  : `${gpu.name} is offered to inference`,
            docs: NETWORK_DOCS_URL,
          },
    )
  }
  out.push(
    input.discoveryFound === undefined
      ? {
          id: 'discovery-found-zero',
          state: 'unknown',
          detail:
            'pass discoveryFound (how many hubs or devices the discovery you ran returned) to judge this',
          docs: NETWORK_DOCS_URL,
        }
      : {
          id: 'discovery-found-zero',
          state: input.discoveryFound === 0 ? 'found' : 'clear',
          detail:
            input.discoveryFound === 0
              ? 'LAN discovery returned nothing: from a bridge network, multicast and broadcast never reach the LAN'
              : `discovery returned ${String(input.discoveryFound)}`,
          docs: NETWORK_DOCS_URL,
        },
  )
  return out
}

export interface NetworkDoctorResult {
  readonly status: 'ok'
  readonly docs: string
  readonly findings: readonly NetworkFinding[]
  readonly composeProposal: (ComposeProposal & { readonly note: string }) | null
  /** The image tag to use with an Intel iGPU; says so when the generation is not known from the name. */
  readonly imageHint: string | null
  readonly next: string
}

export function networkDoctorResult(
  inputs: NetworkDoctorInputs,
  currentCompose: string | undefined,
): NetworkDoctorResult {
  const findings = networkFindings(inputs)
  const found = (id: FindingId): boolean => findings.some((f) => f.id === id && f.state === 'found')
  const hostNetwork = found('bridge-only-address') || found('discovery-found-zero')
  const renderNode = found('gpu-without-render-node')
  const proposal =
    hostNetwork || renderNode
      ? proposeComposeChanges(currentCompose, { hostNetwork, renderNode, logRotation: true })
      : null
  const gpu = inputs.hardware.ok ? integratedGpuOfUnits(unitsOfSlots(inputs.hardware.value)) : null
  const variant = gpu !== null && gpu.type === 'intel' ? intelVariantForName(gpu.name) : null
  const imageHint =
    !renderNode || gpu === null || gpu.type !== 'intel'
      ? null
      : variant === 'intel-legacy'
        ? `${gpu.name} is Gen8 to Gen11: use the intel-legacy-latest image`
        : variant === 'intel'
          ? `${gpu.name} is Gen12 or newer: use the intel-latest image`
          : `the GPU generation is not known from its name (${gpu.name}), so no image is proposed: Gen8 to Gen11 needs intel-legacy-latest, Gen12 and newer intel-latest`
  return {
    status: 'ok',
    docs: NETWORK_DOCS_URL,
    findings,
    imageHint,
    composeProposal:
      proposal === null
        ? null
        : {
            ...proposal,
            note: 'This is a proposal. The assistant never edits the host file: the person applies the diff, then runs `docker compose up -d` (a restart of the hub), and passes currentCompose to get a diff against their own file.',
          },
    next: hostNetwork
      ? `After the restart, re-read the palette with configure_network; if the hub must stay on a bridge, add the address people use as a custom address and tick its roles (${NETWORK_DOCS_BRIDGE}).`
      : 'Nothing in the compose file needs to change for these findings.',
  }
}

export async function networkDoctor(
  ctx: McpContext,
  args: {
    readonly nodeId?: string
    readonly discoveryFound?: number
    readonly currentCompose?: string
  },
): Promise<NetworkDoctorResult | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const nodeId = args.nodeId ?? 'hub'
    const [addresses, hardware, devices] = await Promise.all([
      readQuery(client, 'localNetwork.getAddresses', {}, AddressBookSchema),
      readQuery(client, 'platformProbe.getHardware', { nodeId }, HardwareSchema),
      readQuery(
        client,
        'pipelineOrchestrator.getNodeInferenceDevices',
        { nodeId },
        InferenceDevicesSchema,
      ),
    ])
    return networkDoctorResult(
      { addresses, hardware, devices, discoveryFound: args.discoveryFound },
      args.currentCompose,
    )
  })
}

export function registerNetworkDoctor(server: McpServer, ctx: McpContext): void {
  server.tool(
    NETWORK_DOCTOR_TOOL,
    `Read-only. Checks three things behind most container-network reports: the hub advertises only a bridge (container) address, a GPU is detected but no render node (/dev/dri) is mapped, and discovery found 0 (pass discoveryFound, the count you saw). Each is found, clear or unknown (a read that failed is unknown, never clear). When something is found it proposes ONE compose change as a diff (network_mode host, /dev/dri) for the person to apply; pass currentCompose (their compose file text) for a diff against it. It never edits a host file. Based on ${NETWORK_DOCS_URL}.`,
    {
      nodeId: z.string().min(1).max(100).optional().describe('The hub node; default "hub".'),
      discoveryFound: z.number().int().min(0).optional(),
      currentCompose: z.string().max(50_000).optional(),
    },
    async ({ nodeId, discoveryFound, currentCompose }): Promise<ToolTextResult> =>
      text(
        await networkDoctor(ctx, {
          ...(nodeId === undefined ? {} : { nodeId }),
          ...(discoveryFound === undefined ? {} : { discoveryFound }),
          ...(currentCompose === undefined ? {} : { currentCompose }),
        }),
      ),
  )
}
