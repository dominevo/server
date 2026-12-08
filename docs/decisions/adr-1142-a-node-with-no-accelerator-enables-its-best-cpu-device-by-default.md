---
id: D1142
title: A node with no available accelerator enables its best CPU device by default
status: accepted
date: 2026-12-08
supersedes:
applies-to:
  - packages/addon-pipeline-orchestrator/src/inference-device-model.ts
  - packages/cli/src/mcp/inference-device-step.ts
  - packages/addon-model-studio/src/ui/installed-activation.ts
---

## Context

CPU-class devices (`cpu`, `openvino:cpu`) were opt-IN so the balancer would not
spread sessions onto the CPU next to an accelerator (D215). On a fresh CPU-only
AMD hub (planning#1031) both were available and disabled. The runner's selected
engine there is `openvino:cpu`; `isNonFunctionalOrOff` only forgives a disabled
key that starts with `cpu`, so the engine was read as an excluded default pool
and `attach-pipeline` refused every camera ("no eligible inference device (no
default-pool fallback)"). The benchmark refused ("available but not enabled"),
Auto tune planned nothing, and nothing named the one manual step.

## Decision

`mergeInferenceDevices` enables exactly one CPU-class device by default, at
node level: when the probe reports NO available non-CPU device, the best CPU
device with no stored entry is `enabled:true` — `openvino:cpu` if present, else
`cpu`. Any available accelerator, even one the operator stored as disabled,
keeps every CPU-class device opt-IN (D215 unchanged). A stored entry, true or
false, always wins. A Coral is an accelerator (D912), so it counts.

Benchmark, Auto tune (`configure_setup_pipeline`, `setup_pipeline.nextSteps`)
name the exact step (`setAgentInferenceDevices`, `agentNodeId`, the device key)
whenever a node has available devices and none enabled.

The CPU fallback (`accelerator-preferred`) covers every CPU-class device,
`openvino:cpu` included, so adding an accelerator later takes the node off the
CPU even when the CPU entry is stored enabled. Device rows carry `stored`
(an entry exists vs a derived default); Activate / Settings save write only
stored entries plus the patched one, so a derived default is never frozen.

## Consequences

A CPU-only node detects with no operator action. An operator who disables the
only CPU device of an `openvino:cpu` node still gets the "no eligible device"
refusal, which is their statement. A disabled bare `cpu` keeps serving through
the runner's default pool, as before.

A probe blip is the remaining edge: while the only accelerator is reported
unavailable, a CPU-class device that is enabled (stored, or the derived
default) is eligible and serves; when the accelerator returns it is
`accelerator-preferred` again and sessions move back on the next election.
Nothing is stored by the blip itself.
