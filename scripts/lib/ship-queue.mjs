/**
 * The machine-wide ship queue (planning#1143).
 *
 * Several sessions on one machine ship through `npm run ship`; each staging CI
 * run takes ~13 minutes, so two of them racing lose to "main moved". The queue
 * serialises them: one lock, held from the rebase on origin/main until the
 * promote is final, so the next shipper rebases onto the promoted main.
 *
 * Layout under `dir` (default `~/.dominevo/ship-queue`):
 *   tickets/<enqueuedAt>-<pid>.json   one per waiting or holding shipper, FIFO by name
 *   lock/holder.json                  the holder; `lock/` is created with an atomic mkdir
 *
 * Only the head of the queue ever touches the lock, so a take-over of a dead
 * or abandoned holder has one contender. A dead pid is checked on the same
 * machine only (a stable machine id, not the hostname); a holder on another
 * machine is judged by the hard timeout alone, a live local one never ages out.
 */
import nodeFs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

/** A lock older than this is abandoned whatever its pid says. */
export const ABANDONED_AFTER_MS = 60 * 60 * 1000
/** A lock dir with no holder file this long is a crashed acquire. */
const HOLDERLESS_AFTER_MS = 30 * 1000
export const POLL_MS = 15 * 1000

/**
 * A machine identity that survives a hostname change (DHCP renames a Mac):
 * the platform UUID on darwin, /etc/machine-id on linux, else the hostname.
 */
export function machineId() {
  try {
    if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
      })
      const m = /"IOPlatformUUID" = "([^"]+)"/.exec(out)
      if (m) return m[1]
    } else {
      const id = nodeFs.readFileSync('/etc/machine-id', 'utf8').trim()
      if (id) return id
    }
  } catch {}
  return os.hostname()
}

export function defaultQueueDir() {
  return path.join(os.homedir(), '.dominevo', 'ship-queue')
}

/** `pid` exists (signal 0). EPERM means it exists but is not ours. */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m === 0 ? `${s}s` : `${m}m${String(s % 60).padStart(2, '0')}s`
}

/**
 * @param {object} options
 * @param {string} options.dir queue directory
 * @param {string} options.branch what this shipper is landing
 * @param {number} [options.pid]
 * @param {string} [options.host]
 * @param {() => number} [options.now] clock, ms
 * @param {(pid: number) => boolean} [options.isAlive]
 * @param {typeof nodeFs} [options.fs]
 * @param {(line: string) => void} [options.log]
 * @param {number} [options.abandonedAfterMs]
 */
export function createShipQueue(options) {
  const fs = options.fs ?? nodeFs
  const now = options.now ?? Date.now
  const isAlive = options.isAlive ?? pidAlive
  const pid = options.pid ?? process.pid
  const host = options.host ?? machineId()
  const log = options.log ?? (() => {})
  const abandonedAfterMs = options.abandonedAfterMs ?? ABANDONED_AFTER_MS
  const ticketsDir = path.join(options.dir, 'tickets')
  const lockDir = path.join(options.dir, 'lock')
  const holderFile = path.join(lockDir, 'holder.json')
  let ticketName = null
  let holding = false

  const readJson = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  }
  const sameHostDead = (entry) => entry.host === host && !isAlive(entry.pid)

  function enqueue() {
    fs.mkdirSync(ticketsDir, { recursive: true })
    const enqueuedAt = now()
    ticketName = `${String(enqueuedAt).padStart(15, '0')}-${pid}.json`
    fs.writeFileSync(
      path.join(ticketsDir, ticketName),
      JSON.stringify({ pid, host, branch: options.branch, enqueuedAt }),
    )
  }

  /** Tickets in FIFO order; a ticket of a dead same-host shipper is dropped. */
  function liveTickets() {
    const out = []
    for (const name of fs.readdirSync(ticketsDir).sort()) {
      const ticket = readJson(path.join(ticketsDir, name))
      if (ticket === null || (name !== ticketName && sameHostDead(ticket))) {
        fs.rmSync(path.join(ticketsDir, name), { force: true })
        continue
      }
      out.push({ name, ...ticket })
    }
    return out
  }

  /** Why the current lock is free to take, or null while it is genuinely held. */
  function lockVerdict() {
    const holder = readJson(holderFile)
    if (holder === null) {
      let age = 0
      try {
        age = now() - fs.statSync(lockDir).mtimeMs
      } catch {
        return { free: true, why: null }
      }
      return age > HOLDERLESS_AFTER_MS
        ? { free: true, why: `lock without a holder for ${formatDuration(age)}` }
        : { free: false, holder: null }
    }
    if (sameHostDead(holder))
      return { free: true, why: `holder pid ${holder.pid} (${holder.branch}) is dead` }
    // A live pid on this machine is never abandoned: a long CI run is legitimate.
    // Only a holder whose pid cannot be probed (another machine) ages out.
    const age = now() - holder.startedAt
    if (holder.host !== host && age > abandonedAfterMs)
      return {
        free: true,
        why: `holder pid ${holder.pid} (${holder.branch}) held the lock ${formatDuration(age)}, over the ${formatDuration(abandonedAfterMs)} limit: abandoned`,
      }
    return { free: false, holder }
  }

  /**
   * One attempt. `{ acquired: true }` when the lock is ours; otherwise who has
   * it (or is ahead of us) so the caller can say so.
   */
  function tryAcquire() {
    if (ticketName === null) enqueue()
    const holder = readJson(holderFile)
    // The holder's own ticket is accounted for by the lock, not by the queue.
    const isHolder = (t) => holder !== null && t.pid === holder.pid && t.host === holder.host
    const tickets = liveTickets().filter((t) => t.name === ticketName || !isHolder(t))
    const head = tickets[0]
    if (head !== undefined && head.name !== ticketName) {
      return { acquired: false, ahead: tickets.findIndex((t) => t.name === ticketName), head }
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.mkdirSync(lockDir)
        fs.writeFileSync(
          holderFile,
          JSON.stringify({ pid, host, branch: options.branch, startedAt: now() }),
        )
        holding = true
        return { acquired: true }
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
        const verdict = lockVerdict()
        if (!verdict.free) return { acquired: false, ahead: 0, holder: verdict.holder }
        if (verdict.why !== null) log(`ship: taking over the queue lock: ${verdict.why}`)
        for (const t of liveTickets()) {
          if (t.name !== ticketName && isHolder(t))
            fs.rmSync(path.join(ticketsDir, t.name), { force: true })
        }
        fs.rmSync(lockDir, { recursive: true, force: true })
      }
    }
    return { acquired: false, ahead: 0, holder: null }
  }

  /** Waits for the lock, saying who holds it; resolves once it is ours. */
  async function acquire({ sleep, pollMs = POLL_MS }) {
    let lastLine = ''
    let lastLoggedAt = 0
    for (;;) {
      const r = tryAcquire()
      if (r.acquired) return
      const who = r.holder ?? r.head
      const line = `ship: queued (${r.ahead} ahead); held by ${who?.branch ?? 'another shipper'} (pid ${who?.pid ?? '?'}, ${who?.host ?? '?'}) for ${formatDuration(now() - (who?.startedAt ?? who?.enqueuedAt ?? now()))}`
      if (now() - lastLoggedAt >= 60_000 || lastLine === '') {
        log(line)
        lastLoggedAt = now()
      }
      lastLine = line
      await sleep(pollMs)
    }
  }

  /** Idempotent: drops our ticket and, if we hold it, the lock. */
  function release() {
    if (holding) {
      const holder = readJson(holderFile)
      if (holder === null || holder.pid === pid) fs.rmSync(lockDir, { recursive: true, force: true })
      holding = false
    }
    if (ticketName !== null) {
      fs.rmSync(path.join(ticketsDir, ticketName), { force: true })
      ticketName = null
    }
  }

  return { acquire, tryAcquire, release, isHolding: () => holding }
}
