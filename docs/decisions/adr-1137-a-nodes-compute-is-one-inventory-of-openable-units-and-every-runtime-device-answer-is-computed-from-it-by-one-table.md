---
id: D1137
title: A node's compute is one inventory of openable units, and every runtime/device answer is computed from it by one table
status: accepted
date: 2026-12-07
supersedes:
applies-to:
  - packages/types/src/inference/compute-inventory.ts
  - packages/types/src/interfaces/platform.ts
  - packages/system/src/builtins/platform-probe/**
covers:
  - packages/types/src/inference/**
  - packages/system/src/kernel/hwaccel/**
  - packages/system/src/kernel/inference/**
  - packages/addon-pipeline/src/detection-pipeline/runtimes.ts
---

## Context

"Which engines and devices can this node run" is answered by four probes and
three functions that do not agree:

- Four presence probes: `platform-scorer.probeHardware` (HardwareInfo),
  `hwaccel-resolver.probePlatform` (decode + inference default),
  `local-python-runtimes.localHardwareInfo` (a stub HardwareInfo with the GPU
  type as its name) and `addon-pipeline/runtimes.envToHardwareInfo` (a narrowed
  re-wrap). One decides NVIDIA by `nvidia-smi`, another by `/dev/nvidia0`; one
  lists `/dev/dri`, another opens it; an Intel NPU is gated on a CPU-name regex
  in one and on nothing in the other.
- Three functions with their own per-vendor branches:
  `supportedRuntimes`/`runtimeDevices` (UI), `scoreRuntimes` (default) and
  `enumerateInferenceDevices` (dispatch). The UI offers `openvino:cpu`,
  `openvino:auto`, CoreML `ane/gpu/cpu` and the ONNX CoreML EP that are never
  dispatched; an Intel Mac is offered CoreML and dispatched nothing; WebGPU is
  recognised by matching the text of a score reason.
- The CPU is not a unit. Every node has one, but the only path to an OpenVINO
  CPU pool was the AMD-GPU branch, until planning#996 added a marker for "x64,
  no accelerator". A CPU-only node (planning#994/#996, a user on a bridge
  network with no `/dev/dri`) was dispatched to `cpu/onnx` for a model that has
  no ONNX build, 562 times.
- Every new host shape (an iGPU without a device node, a Coral not passed in,
  an AMD CPU named like a GPU) found a branch that guessed from a name. Specs
  ran against the developer's real host, so CI on another host disagreed
  (planning#996, accelerator-reprobe on linux x64).

Fixing each case added one more branch. The shape of the data is the bug.

## Decision

A node's compute is ONE inventory, built by ONE probe: a list of units
`{ kind: cpu | gpu | npu | tpu, vendor, arch?, model?, id, openable, evidence }`.
The CPU is always a unit. A unit exists only if its device node is present AND
openable in this process (D919, D845); a name, a sysfs vendor id or a CPU model
string may describe a unit, never create one.

Four stated exceptions, and no others:

1. **Present but unopenable is kept, typed.** A unit whose hardware is there
   but cannot run (a Coral whose usbfs node is refused, a PCIe function with no
   driver) stays in the list with `openable: false` and an `unavailableReason`,
   so it is never silently absent (D393, D919). Only `openable` units are
   offered. A GPU or accel node that exists but does not open is not a unit; the
   probe names it in `refused` and the node logs it.
2. **Platform-guaranteed units.** Apple Silicon (darwin arm64) has a GPU and a
   Neural Engine by construction and no device node to open; they come from
   platform and arch.
3. **Windows has no device nodes.** Its units come from WMI / PnP, matched on
   PCI vendor ids where the source gives them; `openable` is the platform's
   answer (the driver is installed and reports the adapter).
4. **The Coral delegate fallback.** On a host whose USB bus cannot be observed,
   an installed libedgetpu delegate yields one USB unit (D919). It is the only
   unit created by something other than a node, and only where nothing better
   exists.

WSL2 has no `/dev/nvidiaN`; `/dev/dxg` opening together with an answering
`nvidia-smi` is its node-and-vendor evidence.

Which runtime can use which unit is DATA: one table of rows
`{ runtime, device, unit match (kind + vendor + platform/arch), requires (an
installed EP / package), score }`. `availableDevices(inventory, installed)` is
the cross-product of the inventory with that table, and it is the only answer:
the UI catalog, the node default, dispatch enumeration, the model format pick,
auto-tune's accelerator column and the MCP all read it. Policy (preferences,
a user's pin, "never auto-pick" for a Coral, D39) is applied on top of that
list and never adds a device to it.

The ffmpeg decode backend reads the same inventory (its own small table:
unit → hwaccel backends); D926's libva init probe stays as the runtime check.

## Consequences

- `HardwareInfo`'s single gpu/npu/coral/nvidia slots become a view derived from
  the inventory, kept only while consumers migrate; then removed.
- A new accelerator is one inventory detector plus table rows, not edits to
  three functions.
- A device the UI shows is a device dispatch can use, by construction.
- **Pins.** A pin the table no longer OFFERS but the host still opens (an
  enabled `openvino:cpu` on an Intel iGPU node, `pinWhen` in the table) keeps
  dispatching: the orchestrator adds it to the probed list from the stored
  settings (`enumerateInferenceDevicesWithPins`), and it is never listed as a
  choice. A pin the host cannot open stays ABSENT (D919) and keeps the logged
  refusal (`inference device ABSENT`, once per failed load, tagged with the
  camera). A select showing a stored value the list lacks renders it as
  "pinned, not offered", never blank.
- **One node, one answer.** The node-default resolver and
  `platform-probe.getHardware` read the same accelerator facts file, merged by
  `deviceKey`, so a WebGPU adapter the boot probe opened is never dropped by a
  pool that published other facts first.
  The boot probe REPLACES the file (this boot's own truth, so a row from a
  previous boot never survives a restart); pools publish into it by `deviceKey`.
- `hardware-class` (auto-tune) classifies from units, not a CPU-name regex.
- Migration touches the pipeline, the orchestrator, model-studio, the CLI MCP
  and agent-service; it is phased so each step ships alone.

## Enforcement

Exists now:

- A host-fixture matrix spec (`platform-probe/__tests__/compute-inventory.spec.ts`:
  Apple Silicon, Intel Mac, Intel iGPU + NPU, an Intel iGPU in a container
  without `/dev/dri`, AMD iGPU, N100, NVIDIA with and without an openable
  `/dev/nvidiaN`, WSL2, Coral USB and PCIe present / absent / unopenable, bare
  x64, linux arm64, Windows) asserts the full unit list and the derived
  `HardwareInfo` per fixture. Every presence gate was removed once and its spec
  failed.

- `inference/device-rules.ts` is the table and `inference/available-devices.ts`
  is `availableDevices(inventory, installed)`. `supportedRuntimes`,
  `runtimeDevices`, `scoreRuntimes` and `enumerateInferenceDevices` are views of
  it (`HardwareInfo` is bridged back to an inventory by `hostFactsOfHardware`
  until their callers hold the inventory). `accelerator-matrix.spec.ts` pins
  each view per simulated host and `available-devices.spec.ts` pins the answer
  itself. P3 closed every place the old rules contradicted this record: a unit
  exists only if it opens and the CPU always does; a runtime is offered only
  when installable on the node AND it has a device; the UI list, the default
  and dispatch all read that one answer. Consequences: a Coral that does not
  open, or an NVIDIA card without its CUDA EP, no longer removes
  `openvino:cpu`; `openvino` is a supported runtime wherever `openvino:cpu`
  dispatches; CoreML is Apple Silicon only; an openable Intel NPU is dispatched
  with or without an iGPU; the `edgetpu` and CoreML-EP placeholders are gone;
  WebGPU needs the installed plugin EP and an opened adapter (read from the
  accelerator facts), never a GPU vendor; `HardwareInfo.gpus` carries every GPU
  of a multi-GPU host. Hardware that was never probed (`unprobed` / inventory
  `partial`) cannot prove an absence, so no rule that needs one holds. The two
  exceptions that stay are a deliberate alias (`openvino:auto`, UI-only, shown
  only beside a dispatchable device) and the CoreML unit pins (UI-only choices
  inside the one CoreML pool).

P4 (decode) is in: `kernel/hwaccel/hwaccel-table.ts` is the decode table (unit
-> hwaccel backends; a `platform` row covers VideoToolbox on any Mac, which the
inventory has no unit for, and D3D11VA / DXVA2 on Windows, with no Windows vendor rows because consumers take only the first ranked backend and do not fall through to D3D11VA), and
`createKernelHwAccel` reads the node's compute inventory (only openable units, read once per 10 s per process;
refused nodes logged once per process; an unreadable inventory answers software and is asked
again) instead of `probePlatform`. D926's libva init probe still runs on top of
it. A render node whose vendor the inventory does not know no longer tries
`vaapi` blindly, and a WSL2 NVIDIA unit now offers `cuda` / `nvdec`.
`probePlatform` stays only for the inference default until it reads the inventory.

Later phases add (none exists yet):

- P5 adds a guard refusing `os.platform()` / `os.arch()` / `/dev` reads in
  accelerator specs outside an injected fixture, and a guard refusing per-vendor
  `if` branches on `gpu.type` / `npu.type` outside the inventory detectors and
  the table (baseline for the migrating consumers).

P5a (slots): `scripts/check-no-hardware-slot-readers.ts` refuses a read of the
`gpu` / `gpus` / `npu` / `coral` / `nvidia` slots of a hardware report outside the
compat boundary (`available-devices.ts`: `unitsOfSlots`, `hostFactsOfSlots`,
`hardwareInfoOfSlots`), the producers and the cap schema. The slots stay on the
wire for nodes that predate the inventory; they are removed from the schema once
the oldest such node is gone. The `os.platform()` spec guard above is still open.
