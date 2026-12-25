---
id: D1245
title: A restream is cut only between pictures, and a GPU error in a decode worker gets a new device context or ends the session
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/rtsp/rtp-picture-boundary.ts
  - packages/addon-pipeline/src/stream-broker/rtsp/picture-gate.ts
  - packages/addon-pipeline/src/stream-broker/rtsp/rtsp-session.ts
  - packages/addon-pipeline/src/session-decode/gpu-session-recovery.ts
  - packages/addon-pipeline/src/session-decode/decode-error-counter.ts
  - packages/addon-pipeline/src/session-decode/libav-error-tap.ts
  - packages/addon-pipeline/src/session-decode/decode-worker-child.ts
---

## Context

On a node with an Intel N100 the video decode engine hung, always on HEVC
(planning#1483). Hangs were far more frequent in the minutes around a restream
packet drop (9 in 308 camera-minutes, against 1 in 4,107 without one). That a
damaged picture is what hangs the engine is a supposition. Three facts in the
code are not:

- **The drop cut pictures.** Over `MAX_WRITE_BUFFER` the RTSP session dropped from
  the packet in hand to the next keyframe, wherever in a picture that packet was.
- **The restart was damaged too.** On an open-GOP HEVC stream the "next keyframe"
  is a CRA picture, and the RASL pictures that follow it refer to pictures the
  client never got. On a real bitstream this gave far more missing references
  than the cut itself.
- **The worker went on using the lost GPU.** After one failed filter call it
  "degraded to software", but gave the same device context to the new decoder,
  with four threads and a full-picture download, until the session ended. Nothing
  of this was visible, because libav logs at FATAL.

## Decision

**A client that falls behind loses whole pictures.** The RTSP session finishes
the picture it is sending, then drops to the next random access picture. That
picture is sent with its parameter sets and SEI, and the RASL pictures of the CRA
or BLA it restarts on are skipped. The boundary is read from the stream (first
slice of a picture, access-unit delimiter, parameter sets, FU start, marker),
never from one sign alone. A picture with a recovery point SEI is a random access
picture too: an intra-refresh stream has no other. A stream that shows none at all
does not leave a cut client without video: after 100 pictures it resumes at
parameter sets, after 600 at any picture, counted as `resumedWithoutKeyframe`.
A client still behind at such a point counts as one missed keyframe. Finishing a picture has a bound, `MAX_PICTURE_BACKLOG`
(8 MiB): at it the picture is cut inside, and that cut is counted by name.

**A GPU error is answered with a new device context, a bounded number of times,
and then with the end of the session.** One failed filter call is not a GPU
error: it costs one picture and the filter is built again. A run of them, a run
of libav lines about the GPU or its driver with no picture between, a first
surface that fails inside a configured filter, or a decoder that leaves the GPU is
one. The worker then frees
the device context and makes a new one after 250 ms, 1 s and 2.5 s; the attempts
are earned back after 60 s. When they are spent it sends `hardwareFailed` and
ends, and the runner journals a `no-first-frame` outcome, so the node reaches
`node-decode-failed` by the road of D1207. The CPU is never the answer to a GPU
error.

**"hardware accelerator failed to decode picture" is not evidence of a GPU
error.** libav's H.264 and H.265 decoders write that line for every backend and
name no cause. After one lost slice VideoToolbox refuses each picture until the
next keyframe, on a healthy GPU, and the line comes once for each. It is counted
in `hardwareErrors` and starts nothing. On VAAPI a failed driver call writes its own
line first (`Failed to begin picture decode issue`, `Failed to end picture decode
issue`), at least one per picture, and that line does count: 24 pictures with none
decoded between. A hang that libav only meets when it reads the surface fails the
scale filter, and three of those in a row are the fault.

**A filter that cannot be CONFIGURED is not a GPU error.** That is a property of
the stream or of the driver, and it says nothing about the GPU's health. The
session keeps the hardware decoder and the same device context, downloads every
picture whole and scales on the CPU. The filter graphs name the download format
of the surface (`nv12` for 8 bits, `p010le` for 10): `hwdownload` takes no other.

**A session reports its first frame when pixels were delivered**, not when a
picture was decoded. Otherwise each new session of a node whose filter always
fails would clear the failures the last one recorded.

**The Intel GPU compiles inference kernels on one thread** (interim, planning#1478).

## Consequences

- A slow client can hold up to 8 MiB instead of 2 MiB, for the length of one picture.
- On an open-GOP stream it loses a few more pictures after a cut; before, it got
  them broken.
- A node whose scale filter never configures decodes on the GPU with a full
  download, which costs more CPU. A backend for which no scale filter is known
  has the same path, and a node with no hardware decoder keeps its CPU decode.
  The `detection first frame` line says which: `decodeBackend` and `scalePath`.
- `decodeBackend` is the device the decoder was given. Where no scale filter is
  known, libav can still leave that device for the CPU without saying so.
- A client that resumed without a random access picture shows damage until the
  stream has refreshed the picture. The wait is some seconds without video.
- A stream the hardware cannot decode at all is still decoded by libav on the
  CPU, as it always was; the worker now says so and holds no device context for it.
- A call that never returns inside libav cannot be rebuilt from inside. The pull
  deadline ends that worker, and the next one has a new context.
- A VideoToolbox session that is really dead writes no line that counts. The pull
  deadline ends that worker.
- Not known: which of these lines the N100 wrote while it hung (libav's errors were
  not logged then), and whether another backend's driver reports a damaged picture
  with a line of its own.
- A camera whose GPU fails less than once a minute keeps rebuilding: read
  `gpuRebuilds` on the metrics line.
- The first load of each model on an Intel GPU is slower, by an estimated factor
  of up to four, once per model until the compiled-model cache has it.
- Not proven on a real node: that a cut picture hangs the engine, and that a new
  device context brings back an engine that hung.

## Enforcement

`rtsp-drop-at-picture-boundary.spec.ts` decodes what a slow client got from real
H.264 and H.265 bitstreams and allows no missing reference and no partial picture;
`picture-gate.spec.ts` covers the bounds, the recovery point and the fallback. `gpu-session-rebuild.spec.ts` runs the
real worker loop against a fake binding, and fails if a decoder is ever made on a
used-up context, or if a filter that does not configure costs one. `decode-error-counter.spec.ts` counts on the real decoder.
`test_inference_pool_ov_threads.py` covers the compile threads.
