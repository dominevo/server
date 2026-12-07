---
id: D1137
title: A node's compute is one inventory of openable units, and every runtime/device answer is computed from it by one table
status: accepted
date: 2026-12-07
supersedes:
applies-to:
  - packages/types/src/inference/**
  - packages/types/src/interfaces/platform.ts
  - packages/system/src/builtins/platform-probe/**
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
- `hardware-class` (auto-tune) classifies from units, not a CPU-name regex.
- Migration touches the pipeline, the orchestrator, model-studio, the CLI MCP
  and agent-service; it is phased so each step ships alone.

## Enforcement

- A host-fixture matrix spec (Apple Silicon, Intel Mac, Intel iGPU+NPU,
  Intel iGPU without /dev/dri, AMD iGPU, N100, NVIDIA with/without the CUDA EP,
  Coral USB/PCIe, bare x64, linux arm64, Windows) asserts the full device list
  and that UI list == dispatch list for each.
- A guard refusing `os.platform()`/`os.arch()`/`/dev` reads in accelerator
  specs outside an injected fixture.
- A guard refusing per-vendor `if` branches on `gpu.type`/`npu.type` outside the
  inventory detectors and the table (baseline for the migrating consumers).
