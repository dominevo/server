# Baichuan Reolink Engineer — Memory Index

- [GetEnc cmd56 wake-burst asymmetry (dominevo vs plugin catalog)](getenc_wake_burst_asymmetry.md) — WHY GetEnc(cmd56) times out on dominevo but not plugin catalog on the same battery doorbell: dominevo fans out a concurrent command BURST on one BCUDP socket at each wake + re-fires getEnc on a poll; plugin catalog is fully sequential, caches getVideoStreamOptions, and does NOTHING proactive on awake.
