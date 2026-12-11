import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { Ctx, Desk, Limit, Limits, Proc, Sys } from '../types'
import { deskRows, deskSvg } from './desk'
import { chart, meter, ring } from './tui'
import type { Arc, Line } from './tui'

// Lab Monitor: Claude's 5-hour and weekly limits (read from the rate-limit
// figures every response already carries, so no tokens are spent) and the
// Mac's CPU and memory (macOS's own iostat and vm_stat streams, which cost
// next to nothing). Sampling runs only while the pane is open.

const PANE = 'lab-monitor'
const TITLE = 'Lab Monitor'
const LIMITS_KEY = 'limits'
const HIST = 40 // samples kept: 2 minutes at 3 s, about 3 at 5 s

const EMPTY_SYS: Sys = {
  cpu: 0, user: 0, sys: 0, load: 0, cpuHist: [], memHist: [],
  app: 0, wired: 0, comp: 0, total: 0, pressure: 0, swap: 0, cores: 0,
  netIn: 0, netOut: 0, top: [], thermal: 0, at: 0,
}
const sysAtom = atom({ plugin: 'lab-monitor', key: 'sys' } as const, EMPTY_SYS, { shape: 'sys-3' })
const deskAtom = atom({ plugin: 'lab-monitor', key: 'desk' } as const, { state: 'idle', tool: '' } as Desk, { shape: 'desk-1' })
const frameAtom = atom({ plugin: 'lab-monitor', key: 'deskFrame' } as const, 0)
const ctxAtom = atom({ plugin: 'lab-monitor', key: 'ctx' } as const, { window: 0 } as Ctx, { shape: 'ctx-1' })
const limitsAtom = atom({ plugin: 'lab-monitor', key: 'limits' } as const, { at: 0, now: 0 } as Limits, {
  shape: 'limits-1',
})
const openAtom = atom({ plugin: 'lab-monitor', key: 'isOpen' } as const, false)

// Mid-tone colors that read on both the light lab and the black lab.
const VIOLET = '#8b72d8'
const LILAC = '#a99be0'
const AMBER = '#e0962f'
const ROSE = '#e5587a'
const MINT = '#36b487'
const GRAY = '#8a8a93'
const TRACK = '#80808030'
const LINE = '#80808040'

const usageColor = (p: number) => (p >= 85 ? ROSE : p >= 60 ? AMBER : VIOLET)
const loadColor = (p: number) => (p >= 85 ? ROSE : p >= 60 ? AMBER : MINT)

// ---------- sampling ----------
//
// The samplers only fill module-level caches; the drawing changes once per
// tick, when iostat reports. One redraw per tick (3 s on the desktop, 5 s
// where a terminal is attached) instead of one per figure.

let running = false
let timers: { cancel: () => void }[] = []
let tickSeconds = 3
let hasTerminal = false
let deskState: Desk['state'] = 'idle'
let frameTimer: { cancel: () => void } | undefined
let ticks = 0
let lastTickAt = 0
let watchdog: { cancel: () => void } | undefined
const cache = {
  app: 0, wired: 0, comp: 0, total: 0, cores: 0, pressure: 0 as 0 | 1 | 2, swap: 0,
  cpuHist: [] as number[], memHist: [] as number[],
  netIn: 0, netOut: 0, top: [] as Proc[], batt: undefined as Sys['batt'], thermal: 0 as 0 | 1,
}
let lastLimitsAt = -1
let lastMinute = -1

function num(token: string): number {
  const n = Number.parseFloat(token)
  return token.endsWith('K') ? n * 1000 : n
}

async function streamLines($: EngineInterface, argv: string[], onLine: (line: string) => Promise<void> | void) {
  let buffer = ''
  try {
    for await (const piece of $.process.spawn({ argv })) {
      if (!running) {
        break
      }
      if (!('text' in piece) || piece.stream !== 'stdout') {
        continue
      }
      buffer += piece.text
      let cut = buffer.indexOf('\n')
      while (cut >= 0) {
        const line = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 1)
        await onLine(line)
        cut = buffer.indexOf('\n')
      }
    }
  } catch (error) {
    $.ui.log(`lab-monitor: ${argv[0]} stopped: ${String(error)}`, { to: 'debug' })
  }
}

function startCpu($: EngineInterface) {
  let skipped = false
  void streamLines($, ['/usr/sbin/iostat', '-n', '0', '-w', String(tickSeconds)], async line => {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 6 || !/^\d/.test(parts[0] ?? '')) {
      return
    }
    if (!skipped) {
      skipped = true // the first row is the average since boot
      return
    }
    const cpu = Math.max(0, Math.min(100, Math.round(100 - num(parts[2] ?? '100'))))
    const used = cache.app + cache.wired + cache.comp
    cache.cpuHist = [...cache.cpuHist, cpu].slice(-HIST)
    if (cache.total > 0 && used > 0) {
      cache.memHist = [...cache.memHist, Math.round((used / cache.total) * 100)].slice(-HIST)
    }
    ticks += 1
    lastTickAt = await $.clock.now()
    const next: Sys = {
      cpu,
      user: Math.round(num(parts[0] ?? '0')),
      sys: Math.round(num(parts[1] ?? '0')),
      load: num(parts[3] ?? '0'),
      cpuHist: cache.cpuHist,
      memHist: cache.memHist,
      app: cache.app,
      wired: cache.wired,
      comp: cache.comp,
      total: cache.total,
      pressure: cache.pressure,
      swap: cache.swap,
      cores: cache.cores,
      netIn: cache.netIn,
      netOut: cache.netOut,
      top: cache.top,
      batt: cache.batt,
      thermal: cache.thermal,
      at: ticks,
    }
    await update($, sysAtom, () => next)
  })
}

// Bytes in and out per interval, summed over interfaces.
function startNetwork($: EngineInterface) {
  let skipped = false
  void streamLines($, ['/usr/sbin/netstat', '-b', '-w', String(tickSeconds)], line => {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 6 || !/^\d/.test(parts[0] ?? '')) {
      return
    }
    if (!skipped) {
      skipped = true
      return
    }
    cache.netIn = num(parts[2] ?? '0') / tickSeconds
    cache.netOut = num(parts[5] ?? '0') / tickSeconds
  })
}

// The three busiest processes, every 10 seconds.
async function sampleTop($: EngineInterface) {
  try {
    const ps = await $.process.run(['/bin/ps', '-Aceo', 'pcpu,comm', '-r'], { timeoutMs: 5000 })
    const top: Proc[] = []
    for (const line of ps.stdout.split('\n').slice(1)) {
      const m = /^\s*([\d.]+)\s+(.+)$/.exec(line)
      if (m === null || m[2] === 'ps') {
        continue
      }
      top.push({ name: (m[2] ?? '').trim(), cpu: Math.round(Number(m[1])) })
      if (top.length === 3) {
        break
      }
    }
    cache.top = top
  } catch (error) {
    $.ui.log(`lab-monitor: ps failed: ${String(error)}`, { to: 'debug' })
  }
}

// Battery and thermal state, every minute.
async function samplePower($: EngineInterface) {
  try {
    const batt = await $.process.run(['/usr/bin/pmset', '-g', 'batt'], { timeoutMs: 5000 })
    const m = /(\d+)%;\s*([a-zA-Z ]+);/.exec(batt.stdout)
    cache.batt =
      m === null
        ? undefined
        : {
            pct: Number(m[1]),
            isCharging: (m[2] ?? '').trim() === 'charging',
            onPower: batt.stdout.includes("'AC Power'"),
          }
    const therm = await $.process.run(['/usr/bin/pmset', '-g', 'therm'], { timeoutMs: 5000 })
    const limit = /CPU_Speed_Limit\s*=\s*(\d+)/.exec(therm.stdout)
    const level = /warning level[^\d\n]*(\d+)/i.exec(therm.stdout)
    cache.thermal = (limit !== null && Number(limit[1]) < 100) || (level !== null && Number(level[1]) > 0) ? 1 : 0
  } catch (error) {
    $.ui.log(`lab-monitor: pmset failed: ${String(error)}`, { to: 'debug' })
  }
}

function startMemory($: EngineInterface, pageSize: number) {
  const gb = (pages: number) => (pages * pageSize) / 1024 ** 3
  void streamLines($, ['/usr/bin/vm_stat', String(tickSeconds)], line => {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 16 || !/^\d/.test(parts[0] ?? '')) {
      return
    }
    // free active specul inactive throttle wired prgable faults copy 0fill
    // reactive purged file-backed anonymous cmprssed cmprssor ...
    cache.wired = gb(num(parts[5] ?? '0'))
    cache.app = gb(Math.max(0, num(parts[13] ?? '0') - num(parts[6] ?? '0')))
    cache.comp = gb(num(parts[15] ?? '0'))
  })
}

async function sampleSlow($: EngineInterface) {
  try {
    const pressure = await $.process.run(['/usr/bin/memory_pressure', '-Q'], { timeoutMs: 5000 })
    const free = Number(/(\d+)%/.exec(pressure.stdout)?.[1] ?? '100')
    const swap = await $.process.run(['/usr/sbin/sysctl', '-n', 'vm.swapusage'], { timeoutMs: 5000 })
    const used = /used = ([\d.]+)M/.exec(swap.stdout)?.[1]
    cache.pressure = free < 15 ? 2 : free < 35 ? 1 : 0
    cache.swap = used === undefined ? 0 : Number(used) / 1024
  } catch (error) {
    $.ui.log(`lab-monitor: slow sample failed: ${String(error)}`, { to: 'debug' })
  }
}

// Redraws the limits only when a new reading arrived or the minute changed
// (the countdown shows minutes).
async function refreshLimits($: EngineInterface, force = false) {
  const stored = (await $.store.get(LIMITS_KEY)) as Omit<Limits, 'now'> | undefined
  const now = await $.clock.now()
  const minute = Math.floor(now / 60_000)
  const at = stored?.at ?? 0
  if (!force && at === lastLimitsAt && minute === lastMinute) {
    return
  }
  lastLimitsAt = at
  lastMinute = minute
  await update($, limitsAtom, () => ({ ...(stored ?? { at: 0 }), now }))
}

async function startSampling($: EngineInterface) {
  if (running) {
    return
  }
  running = true
  lastTickAt = await $.clock.now()
  try {
    const surfaces = await $.session.surfaces()
    hasTerminal = surfaces.includes('terminal')
    tickSeconds = hasTerminal ? 5 : 3
  } catch {
    tickSeconds = 3
  }
  let pageSize = 16384
  try {
    const hw = await $.process.run(['/usr/sbin/sysctl', '-n', 'hw.pagesize', 'hw.memsize', 'hw.ncpu'], {
      timeoutMs: 5000,
    })
    const [p, m, c] = hw.stdout.trim().split(/\s+/)
    pageSize = Number(p) || pageSize
    cache.total = (Number(m) || 0) / 1024 ** 3
    cache.cores = Number(c) || 0
  } catch (error) {
    $.ui.log(`lab-monitor: sysctl failed: ${String(error)}`, { to: 'debug' })
  }
  startMemory($, pageSize)
  startNetwork($)
  startCpu($)
  void sampleSlow($)
  void sampleTop($)
  void samplePower($)
  void refreshLimits($, true)
  timers = [
    $.clock.every(20_000, () => void sampleSlow($)),
    $.clock.every(10_000, () => void sampleTop($)),
    $.clock.every(60_000, () => void samplePower($)),
    $.clock.every(15_000, () => void refreshLimits($)),
  ]
  restartFrames($)
}

function stopSampling() {
  running = false
  frameTimer?.cancel()
  frameTimer = undefined
  for (const timer of timers) {
    timer.cancel()
  }
  timers = []
}

// The terminal can't animate by itself, so its desk advances a frame on a
// timer: 0.5 s while working, 0.7 s while waiting, 1.6 s while idle. Only
// while the pane is open in a terminal; the desktop animates in CSS.
function restartFrames($: EngineInterface) {
  frameTimer?.cancel()
  frameTimer = undefined
  if (!running || !hasTerminal) {
    return
  }
  const ms = deskState === 'working' ? 500 : deskState === 'waiting' ? 700 : 1600
  frameTimer = $.clock.every(ms, () => void update($, frameAtom, f => (f + 1) % 40))
}

async function setDesk($: EngineInterface, next: Partial<Desk>) {
  await update($, deskAtom, prev => {
    const merged = { ...prev, ...next }
    return merged.state === prev.state && merged.tool === prev.tool ? prev : merged
  })
  if (next.state !== undefined && next.state !== deskState) {
    deskState = next.state
    restartFrames($)
  }
}

// The pane can be drawn without anyone having started the samplers: opened at
// session start before the app attached (the open answers "not placed" and
// the app draws it once it attaches), or the samplers' children died while
// the Mac slept. Every 30 s, start them where the pane is drawn and nothing
// runs, and restart them where iostat has gone quiet. One cheap check, no
// processes.
async function ensureSampling($: EngineInterface) {
  let placed = false
  try {
    placed = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
  } catch {
    return
  }
  if (!placed) {
    return
  }
  if (running) {
    const quiet = (await $.clock.now()) - lastTickAt
    if (quiet < Math.max(20_000, tickSeconds * 4000)) {
      return
    }
    $.ui.log(`lab-monitor: samplers quiet for ${Math.round(quiet / 1000)} s, restarting`, { to: 'debug' })
    stopSampling()
  }
  await update($, openAtom, () => true)
  await startSampling($)
}

function startWatchdog($: EngineInterface) {
  watchdog?.cancel()
  watchdog = $.clock.every(30_000, () => void ensureSampling($))
}

const historyLabel = () => `${Math.max(1, Math.round((HIST * tickSeconds) / 60))}m`

async function openPane($: EngineInterface) {
  const opened = await $.ui.open({ id: PANE, title: TITLE, rows: 20, columns: 46 })
  if (opened.isPlaced) {
    await update($, openAtom, () => true)
    await startSampling($)
  }

  return opened.isPlaced
}

// ---------- this session's context window ----------

async function recordContext($: EngineInterface, context: { percent?: number; tokens?: number; window: number }) {
  const next: Ctx = { pct: context.percent, tokens: context.tokens, window: context.window }
  await update($, ctxAtom, prev =>
    prev.pct === next.pct && prev.tokens === next.tokens && prev.window === next.window ? prev : next,
  )
}

// ---------- rate limits, shared across sessions ----------

async function recordLimits($: EngineInterface, windows: readonly SessionRateLimit[]) {
  const pick = (kind: string): Limit | undefined => {
    const found = windows.find(w => w.kind === kind)
    return found === undefined ? undefined : { pct: found.percentUsed, resetsAt: found.resetsAt }
  }
  const five = pick('five_hour')
  const week = pick('seven_day')
  if (five === undefined && week === undefined) {
    return
  }
  const prev = ((await $.store.get(LIMITS_KEY)) ?? {}) as Partial<Limits>
  const at = await $.clock.now()
  await $.store.set(LIMITS_KEY, { five: five ?? prev.five, week: week ?? prev.week, at })
  if (running) {
    await refreshLimits($, true)
  }
}

// ---------- figures ----------

// "3:12" for hours and minutes, "2d 4h" past a day, "—" when unknown.
function until(resetsAt: string | undefined, now: number): string {
  if (resetsAt === undefined) {
    return '—'
  }
  const mins = Math.max(0, Math.round((Date.parse(resetsAt) - now) / 60_000))
  if (!Number.isFinite(mins)) {
    return '—'
  }
  if (mins >= 1440) {
    return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`
  }
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`
}

function elapsedPct(resetsAt: string | undefined, now: number, windowMs: number): number | undefined {
  if (resetsAt === undefined) {
    return undefined
  }
  const left = Date.parse(resetsAt) - now
  return Number.isFinite(left) ? Math.max(0, Math.min(100, ((windowMs - left) / windowMs) * 100)) : undefined
}

const FIVE_MS = 5 * 3600_000
const WEEK_MS = 7 * 24 * 3600_000

// ---------- desktop drawings (SVG) ----------

const FONT = `font-family="-apple-system,'SF Pro Display',sans-serif"`

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const a0 = (from / 100) * 2 * Math.PI - Math.PI / 2
  const a1 = (Math.min(to, 99.99) / 100) * 2 * Math.PI - Math.PI / 2
  const large = to - from > 50 ? 1 : 0
  const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`
  return `M${p(a0)}A${r} ${r} 0 ${large} 1 ${p(a1)}`
}

// Two big rings: CPU (with a spinner that turns faster as load rises) and
// memory (app, wired and compressed stacked), each with its number inside.
function gaugesSvg(sys: Sys): string {
  const W = 360
  const R = 62
  const cpuC = loadColor(sys.cpu)
  const memUsed = sys.app + sys.wired + sys.comp
  const memPct = sys.total > 0 ? (memUsed / sys.total) * 100 : 0
  const pressC = [MINT, AMBER, ROSE][sys.pressure] ?? MINT
  const spin = sys.cpu >= 85 ? 1.2 : sys.cpu >= 60 ? 2.2 : sys.cpu >= 30 ? 4 : 8
  const glow = (cx: number, c: string, on: boolean) =>
    on ? `<circle cx="${cx}" cy="80" r="${R + 10}" fill="${c}" opacity=".12"/>` : ''

  // CPU ring
  const cx1 = 90
  let s = glow(cx1, cpuC, sys.cpu >= 60)
  s += `<circle cx="${cx1}" cy="80" r="${R}" fill="none" stroke="${TRACK}" stroke-width="14"/>`
  if (sys.cpu > 0) {
    s += `<path d="${arc(cx1, 80, R, 0, sys.cpu)}" fill="none" stroke="${cpuC}" stroke-width="14" stroke-linecap="round"/>`
  }
  s += `<g class="spin" style="animation-duration:${spin}s"><circle cx="${cx1}" cy="80" r="${R - 16}" fill="none" stroke="${cpuC}" stroke-opacity=".55" stroke-width="2" stroke-dasharray="3 9"/></g>`
  s += `<text x="${cx1}" y="86" text-anchor="middle" font-size="34" font-weight="700" fill="${cpuC}" ${FONT}>${sys.at > 0 ? sys.cpu : '–'}<tspan font-size="16">%</tspan></text>`
  s += `<text x="${cx1}" y="108" text-anchor="middle" font-size="12" font-weight="600" fill="${GRAY}" letter-spacing="1.5" ${FONT}>CPU</text>`

  // memory ring
  const cx2 = 270
  s += glow(cx2, pressC, sys.pressure >= 1)
  s += `<circle cx="${cx2}" cy="80" r="${R}" fill="none" stroke="${TRACK}" stroke-width="14"/>`
  if (sys.total > 0) {
    let at = 0
    for (const [v, c] of [[sys.app, VIOLET], [sys.wired, LILAC], [sys.comp, sys.pressure >= 2 ? ROSE : AMBER]] as const) {
      const span = (v / sys.total) * 100
      if (span > 0.8) {
        s += `<path d="${arc(cx2, 80, R, at + 0.4, at + span - 0.4)}" fill="none" stroke="${c}" stroke-width="14"/>`
      }
      at += span
    }
  }
  s += `<text x="${cx2}" y="84" text-anchor="middle" font-size="30" font-weight="700" fill="${memPct >= 85 ? ROSE : VIOLET}" ${FONT}>${sys.total > 0 ? memUsed.toFixed(1) : '–'}</text>`
  s += `<text x="${cx2}" y="102" text-anchor="middle" font-size="12" fill="${GRAY}" ${FONT}>/ ${Math.round(sys.total) || '–'} GB</text>`
  s += `<circle cx="${cx2 - 20}" cy="117" r="4" fill="${pressC}"/><text x="${cx2 - 12}" y="121" font-size="12" font-weight="600" fill="${GRAY}" letter-spacing="1.5" ${FONT}>MEM</text>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="164" viewBox="0 0 ${W} 164"><style>.spin{transform-origin:${cx1}px 80px;animation:r 4s linear infinite}@keyframes r{to{transform:rotate(360deg)}}</style>${s}</svg>`
}

// Two minutes of CPU (area) and memory (line) on one chart.
function historySvg(sys: Sys): string {
  const W = 360
  const H = 70
  const x = (i: number, n: number) => ((HIST - n + i) / (HIST - 1)) * W
  const y = (v: number) => H - (v / 100) * H
  const path = (data: number[]) => data.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i, data.length).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const cpu = sys.cpuHist
  const mem = sys.memHist
  const cpuC = loadColor(sys.cpu)
  let s = ''
  for (const g of [50]) {
    s += `<line x1="0" x2="${W}" y1="${y(g)}" y2="${y(g)}" stroke="${LINE}" stroke-dasharray="2 4"/>`
  }
  if (cpu.length > 1) {
    s += `<path d="${path(cpu)}L${W} ${H}L${x(0, cpu.length)} ${H}Z" fill="url(#h${cpuC.slice(1)})"/><path d="${path(cpu)}" fill="none" stroke="${cpuC}" stroke-width="2"/>`
  }
  if (mem.length > 1) {
    s += `<path d="${path(mem)}" fill="none" stroke="${VIOLET}" stroke-width="2" stroke-dasharray="5 3"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H + 2}" viewBox="0 -1 ${W} ${H + 2}"><defs><linearGradient id="h${cpuC.slice(1)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cpuC}" stop-opacity=".4"/><stop offset="1" stop-color="${cpuC}" stop-opacity="0"/></linearGradient></defs>${s}</svg>`
}

// Compact usage strip: a thin meter per window with a mark at elapsed time.
function usageSvg(limits: Limits, now: number): string {
  const W = 360
  const row = (label: string, limit: Limit | undefined, windowMs: number, y: number) => {
    const bx = 34
    const bw = 230
    let r = `<text x="0" y="${y + 9}" font-size="12" font-weight="700" fill="${GRAY}" ${FONT}>${label}</text>`
    r += `<rect x="${bx}" y="${y}" width="${bw}" height="10" rx="5" fill="${TRACK}"/>`
    if (limit === undefined) {
      return r + `<text x="${W}" y="${y + 9}" text-anchor="end" font-size="12" fill="${GRAY}" ${FONT}>—</text>`
    }
    const c = usageColor(limit.pct)
    r += `<rect x="${bx}" y="${y}" width="${Math.max(10, (Math.min(100, limit.pct) / 100) * bw).toFixed(1)}" height="10" rx="5" fill="${c}"/>`
    const el = elapsedPct(limit.resetsAt, now, windowMs)
    if (el !== undefined) {
      const mx = bx + (el / 100) * bw
      r += `<rect x="${(mx - 1).toFixed(1)}" y="${y - 3}" width="2" height="16" rx="1" fill="${GRAY}"/>`
    }
    r += `<text x="${bx + bw + 40}" y="${y + 10}" text-anchor="end" font-size="14" font-weight="700" fill="${c}" ${FONT}>${Math.round(limit.pct)}%</text>`
    r += `<text x="${W}" y="${y + 9}" text-anchor="end" font-size="11" fill="${GRAY}" ${FONT}>${until(limit.resetsAt, now)}</text>`
    return r
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="44" viewBox="0 0 ${W} 44">${row('5h', limits.five, FIVE_MS, 4)}${row('7d', limits.week, WEEK_MS, 28)}</svg>`
}

// Short units for counts: 1.2M, 340K, 12B; tokens as 124k.
function rate(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)}G`
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)}M`
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)}K`
  return `${Math.round(bytes)}B`
}
function tokens(n: number | undefined): string {
  if (n === undefined || n <= 0) return '–'
  return n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M` : `${Math.round(n / 1e3)}k`
}
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

// Bottom row: this session's context ring, then network, the three busiest
// processes, battery and thermal state.
function extrasSvg(sys: Sys, ctx: Ctx): string {
  const W = 360
  const ctxPct = ctx.pct ?? 0
  const ctxC = usageColor(ctxPct)
  let s = `<circle cx="44" cy="50" r="34" fill="none" stroke="${TRACK}" stroke-width="9"/>`
  if (ctxPct > 0) {
    s += `<path d="${arc(44, 50, 34, 0, ctxPct)}" fill="none" stroke="${ctxC}" stroke-width="9" stroke-linecap="round"/>`
  }
  s += `<text x="44" y="57" text-anchor="middle" font-size="20" font-weight="700" fill="${ctx.pct === undefined ? GRAY : ctxC}" ${FONT}>${ctx.pct === undefined ? '–' : Math.round(ctxPct)}<tspan font-size="11">%</tspan></text>`
  s += `<text x="44" y="104" text-anchor="middle" font-size="11" font-weight="600" fill="${GRAY}" letter-spacing="1.5" ${FONT}>CTX</text>`
  s += `<text x="44" y="120" text-anchor="middle" font-size="11" fill="${GRAY}" ${FONT}>${tokens(ctx.tokens)}/${tokens(ctx.window)}</text>`
  s += `<line x1="100" x2="100" y1="6" y2="118" stroke="${LINE}"/>`

  // network
  const x0 = 116
  s += `<text x="${x0}" y="16" font-size="13" font-weight="700" fill="${MINT}" ${FONT}>↓ ${rate(sys.netIn)}<tspan font-size="10" font-weight="400" fill="${GRAY}">/s</tspan></text>`
  s += `<text x="${x0 + 124}" y="16" font-size="13" font-weight="700" fill="${VIOLET}" ${FONT}>↑ ${rate(sys.netOut)}<tspan font-size="10" font-weight="400" fill="${GRAY}">/s</tspan></text>`

  // top processes
  sys.top.slice(0, 3).forEach((proc, i) => {
    const y = 40 + i * 22
    const c = loadColor(Math.min(100, proc.cpu))
    s += `<text x="${x0}" y="${y + 9}" font-size="12" fill="currentColor" opacity=".85" ${FONT}>${esc(short(proc.name, 15))}</text>`
    s += `<rect x="${x0 + 118}" y="${y}" width="70" height="8" rx="4" fill="${TRACK}"/>`
    s += `<rect x="${x0 + 118}" y="${y}" width="${Math.max(4, (Math.min(100, proc.cpu) / 100) * 70).toFixed(1)}" height="8" rx="4" fill="${c}"/>`
    s += `<text x="${W}" y="${y + 9}" text-anchor="end" font-size="12" font-weight="700" fill="${c}" ${FONT}>${proc.cpu}%</text>`
  })

  // battery and thermal
  const yb = 118
  if (sys.batt !== undefined) {
    const b = sys.batt
    const bc = b.pct <= 20 && !b.onPower ? ROSE : b.pct <= 40 && !b.onPower ? AMBER : MINT
    s += `<rect x="${x0}" y="${yb - 9}" width="26" height="13" rx="3" fill="none" stroke="${GRAY}" stroke-width="1.5"/><rect x="${x0 + 26.5}" y="${yb - 5}" width="2.5" height="5" rx="1" fill="${GRAY}"/>`
    s += `<rect x="${x0 + 2.5}" y="${yb - 6.5}" width="${Math.max(1, (b.pct / 100) * 21).toFixed(1)}" height="8" rx="1.5" fill="${bc}"/>`
    s += `<text x="${x0 + 36}" y="${yb + 3}" font-size="13" font-weight="700" fill="${bc}" ${FONT}>${b.pct}%${b.isCharging ? ' ⚡' : b.onPower ? ' ⏻' : ''}</text>`
  } else {
    s += `<text x="${x0}" y="${yb + 3}" font-size="12" fill="${GRAY}" ${FONT}>⏻ AC</text>`
  }
  const tc = sys.thermal === 1 ? ROSE : MINT
  s += `<circle cx="${W - 58}" cy="${yb - 1}" r="4" fill="${tc}"/><text x="${W}" y="${yb + 3}" text-anchor="end" font-size="11" font-weight="600" fill="${GRAY}" letter-spacing="1" ${FONT}>${sys.thermal === 1 ? 'HOT' : 'COOL'}</text>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="130" viewBox="0 0 ${W} 130">${s}</svg>`
}

// Minimized: two small rings and the two limits.
function widgetSvg(sys: Sys, limits: Limits): string {
  const memPct = sys.total > 0 ? ((sys.app + sys.wired + sys.comp) / sys.total) * 100 : 0
  const ring = (cx: number, pct: number, c: string, label: string) =>
    `<circle cx="${cx}" cy="26" r="20" fill="none" stroke="${TRACK}" stroke-width="6"/>` +
    (pct > 0 ? `<path d="${arc(cx, 26, 20, 0, pct)}" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/>` : '') +
    `<text x="${cx}" y="31" text-anchor="middle" font-size="13" font-weight="700" fill="${c}" ${FONT}>${Math.round(pct)}</text>` +
    `<text x="${cx}" y="60" text-anchor="middle" font-size="9" font-weight="700" fill="${GRAY}" ${FONT}>${label}</text>`
  const lim = (y: number, label: string, l: Limit | undefined) =>
    `<text x="112" y="${y}" font-size="10" font-weight="700" fill="${GRAY}" ${FONT}>${label}</text><text x="160" y="${y}" text-anchor="end" font-size="13" font-weight="700" fill="${l === undefined ? GRAY : usageColor(l.pct)}" ${FONT}>${l === undefined ? '—' : `${Math.round(l.pct)}%`}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="64" viewBox="0 0 164 64">${ring(24, sys.cpu, loadColor(sys.cpu), 'CPU')}${ring(76, memPct, memPct >= 85 ? ROSE : VIOLET, 'MEM')}${lim(24, '5h', limits.five)}${lim(46, '7d', limits.week)}</svg>`
}

let dashMemo: { key: string; rows: Line[] } | undefined

const DESK_LABEL = { working: 'WORKING', waiting: 'WAITING', idle: 'IDLE' } as const
const deskColor = (state: Desk['state']) => (state === 'working' ? MINT : state === 'waiting' ? AMBER : GRAY)
function deskChip(desk: Desk): Line {
  return [
    { text: desk.state === 'idle' ? '○ ' : '● ', color: deskColor(desk.state) },
    { text: DESK_LABEL[desk.state], dim: true, bold: true },
    { text: desk.state === 'working' && desk.tool !== '' ? `  ${desk.tool}` : '', dim: true },
  ]
}

// ---------- hooks ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'lab-monitor', description: 'Open the Lab Monitor dashboard' })
    try {
      const usage = await $.session.usage()
      await recordLimits($, usage.rateLimits)
      await recordContext($, usage.context)
    } catch (error) {
      $.ui.log(`lab-monitor: usage unavailable: ${String(error)}`, { to: 'debug' })
    }
    await openPane($)
    startWatchdog($)

    return started
  })

  // The app attaching later draws a pane that was waiting: start sampling now
  // rather than at the next watchdog tick.
  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    await ensureSampling($)

    return attached
  })

  on('command.run', { command: 'lab-monitor' }, async $ => {
    const isPlaced = await openPane($)

    return { text: isPlaced ? 'Lab Monitor opened.' : 'Lab Monitor could not be placed here.' }
  })

  on('session.measure', async ($, e, next) => {
    await recordLimits($, e.rateLimits)
    await recordContext($, e.context)

    return next(e)
  })

  // What Claude is doing, for the desk: raised only on a change.
  on('session.state', async ($, e, next) => {
    await setDesk($, { state: e.status === 'busy' ? 'working' : e.status === 'waiting' ? 'waiting' : 'idle' })

    return next(e)
  })

  // The tool in hand, shown beside WORKING.
  on('tool.call', async ($, e, next) => {
    await setDesk($, { tool: e.tool })

    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      stopSampling()
      await update($, openAtom, () => false)
    }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    stopSampling()
    watchdog?.cancel()
    watchdog = undefined

    return next(e)
  })

  // Desktop: one button above the prompt to bring the dashboard back.
  // Desktop: a button that always sits above the message box, so the
  // dashboard can be brought back however it was closed or hidden.
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    if (e.surface !== 'desktop' || e.props.hasSurvey) {
      return next(e)
    }
    const { Button } = $.ui.resolve(e)

    return <Button key="lab-monitor-open" label="▦ Lab Monitor" variant="secondary" onPress={() => openPane($)} />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const sys = await read($, sysAtom)
    const lim = await read($, limitsAtom)
    const ctx = await read($, ctxAtom)
    const now = lim.now || (await $.clock.now())
    const memUsed = sys.app + sys.wired + sys.comp
    const memPct = sys.total > 0 ? Math.round((memUsed / sys.total) * 100) : 0

    // Terminal: the desktop layout in braille dots — two rings, the history
    // chart and the usage strip. One Box row per line, runs side by side.
    if (e.surface === 'terminal' || !('Svg' in ui)) {
      const cols = Math.max(30, Math.min(60, e.props.bodyColumns))
      // The dashboard part only changes once per sampling tick, while the desk
      // below it changes every frame: keep the last build and reuse it.
      const key = `${sys.at}|${lim.at}|${now}|${ctx.pct}|${ctx.tokens}|${cols}`
      const build = (): Line[] => {
        const rc = Math.floor((cols - 2) / 2)
        const rr = Math.max(5, Math.ceil(rc / 2))
        const cpuC = loadColor(sys.cpu)
        const memC = memPct >= 85 ? ROSE : VIOLET
        const cpuArcs: Arc[] = sys.cpu > 0 ? [{ from: 0, to: sys.cpu, color: cpuC }] : []
        const memArcs: Arc[] = []
        if (sys.total > 0) {
          let at = 0
          for (const [v, c] of [[sys.app, VIOLET], [sys.wired, LILAC], [sys.comp, sys.pressure >= 2 ? ROSE : AMBER]] as const) {
            const span = (v / sys.total) * 100
            memArcs.push({ from: at, to: at + span - 0.6, color: c })
            at += span
          }
        }
        const left = ring(rc, rr, cpuArcs, [{ text: sys.at > 0 ? `${sys.cpu}%` : '–', color: cpuC, bold: true }], [{ text: 'CPU', dim: true }])
        const right = ring(rc, rr, memArcs, [{ text: sys.total > 0 ? `${memUsed.toFixed(1)}G` : '–', color: memC, bold: true }], [
          { text: 'MEM ', dim: true },
          { text: '●', color: [MINT, AMBER, ROSE][sys.pressure] ?? MINT },
        ])
        const rows: Line[] = left.map((l, i) => [...l, { text: '  ' }, ...(right[i] ?? [])])
        rows.push([])
        rows.push(...chart(cols, 3, sys.cpuHist, cpuC, sys.memHist, VIOLET, HIST))
        rows.push([
          { text: '━', color: cpuC },
          { text: ' CPU  ', dim: true },
          { text: '━', color: VIOLET },
          { text: ` MEM  ${historyLabel()}`, dim: true },
        ])
        rows.push([])
        const lw = Math.max(8, cols - 17)
        const limRow = (label: string, l: Limit | undefined, windowMs: number): Line => {
          const c = l === undefined ? GRAY : usageColor(l.pct)
          return [
            { text: `${label} `, dim: true },
            ...meter(lw, l?.pct ?? 0, c, elapsedPct(l?.resetsAt, now, windowMs)),
            { text: ` ${l === undefined ? '—' : `${Math.round(l.pct)}%`}`.padEnd(5), color: c, bold: true },
            { text: ` ${until(l?.resetsAt, now)}`, dim: true },
          ]
        }
        rows.push(limRow('5h', lim.five, FIVE_MS))
        rows.push(limRow('7d', lim.week, WEEK_MS))
        const ctxC = ctx.pct === undefined ? GRAY : usageColor(ctx.pct)
        rows.push([
          { text: 'CX ', dim: true },
          ...meter(lw, ctx.pct ?? 0, ctxC),
          { text: ` ${ctx.pct === undefined ? '—' : `${Math.round(ctx.pct)}%`}`.padEnd(5), color: ctxC, bold: true },
          { text: ` ${tokens(ctx.tokens)}/${tokens(ctx.window)}`, dim: true },
        ])
        rows.push([])
        const power: Line = []
        if (sys.batt !== undefined) {
          const b = sys.batt
          const bc = b.pct <= 20 && !b.onPower ? ROSE : b.pct <= 40 && !b.onPower ? AMBER : MINT
          power.push({ text: '▮ ', color: bc }, { text: `${b.pct}%`, color: bc, bold: true }, { text: b.isCharging ? ' ⚡' : '', color: AMBER })
        }
        power.push({ text: '  ●', color: sys.thermal === 1 ? ROSE : MINT }, { text: sys.thermal === 1 ? ' HOT' : '', color: ROSE, bold: true })
        rows.push([
          { text: '↓ ', color: MINT },
          { text: `${rate(sys.netIn)}`.padEnd(6), color: MINT, bold: true },
          { text: '↑ ', color: VIOLET },
          { text: `${rate(sys.netOut)}`.padEnd(6), color: VIOLET, bold: true },
          { text: ' ' },
          ...power,
        ])
        const nw = Math.min(16, Math.max(8, cols - 22))
        const pw = Math.max(4, cols - nw - 7)
        for (const proc of sys.top.slice(0, 3)) {
          const c = loadColor(Math.min(100, proc.cpu))
          rows.push([
            { text: short(proc.name, nw).padEnd(nw + 1), dim: true },
            ...meter(pw, Math.min(100, proc.cpu), c),
            { text: ` ${proc.cpu}%`.padStart(5), color: c, bold: true },
          ])
        }

        return rows
      }
      if (dashMemo?.key !== key) {
        dashMemo = { key, rows: build() }
      }
      const desk = await read($, deskAtom)
      const f = await read($, frameAtom)
      // the label shows only while Claude works; the picture says the rest
      const rows: Line[] = [...dashMemo.rows, [], ...deskRows(desk.state, f, cols), ...(desk.state === 'working' ? [deskChip(desk)] : [])]

      return (
        <Box flexDirection="column">
          {rows.map((runs, i) => (
            <Box key={`r${i}`} flexDirection="row">
              {runs.length === 0 ? (
                <Text> </Text>
              ) : (
                runs.map((run, j) => (
                  <Text key={`r${i}c${j}`} color={run.color} backgroundColor={run.bg} bold={run.bold} dimColor={run.dim} wrap="clip">
                    {run.text}
                  </Text>
                ))
              )}
            </Box>
          ))}
        </Box>
      )
    }

    const { Svg } = ui
    const desk = await read($, deskAtom)

    if (e.props.placement === 'widget') {
      return <Svg source={widgetSvg(sys, lim)} alt={`CPU ${sys.cpu}%, memory ${memPct}%`} />
    }

    const legend = (color: string, label: string, dashed = false) => (
      <Box flexDirection="row" gap={0.5} alignItems="center" key={label}>
        <Text color={color}>{dashed ? '╌' : '━'}</Text>
        <Text size="caption" dimColor>
          {label}
        </Text>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1} paddingX={1} paddingY={1}>
        <Svg source={gaugesSvg(sys)} alt={`CPU ${sys.cpu}%, memory ${memUsed.toFixed(1)} of ${Math.round(sys.total)} GB`} />
        <Box flexDirection="row" justifyContent="space-around">
          <Text size="caption" dimColor tabular>{`usr ${sys.user}  sys ${sys.sys}  ld ${sys.load.toFixed(1)}`}</Text>
          <Text size="caption" dimColor tabular>{`app ${sys.app.toFixed(1)}  wir ${sys.wired.toFixed(1)}  cmp ${sys.comp.toFixed(1)}`}</Text>
        </Box>
        <Svg source={historySvg(sys)} alt="CPU and memory over the last two minutes" />
        <Box flexDirection="row" gap={2}>
          {legend(loadColor(sys.cpu), 'CPU')}
          {legend(VIOLET, 'MEM', true)}
          <Text size="caption" dimColor>
            {historyLabel()}
          </Text>
        </Box>
        <Box borderStyle="round" borderColor={LINE} paddingX={1} paddingY={1}>
          <Svg source={usageSvg(lim, now)} alt={`5-hour ${lim.five?.pct ?? '—'}%, weekly ${lim.week?.pct ?? '—'}%`} />
        </Box>
        <Box borderStyle="round" borderColor={LINE} paddingX={1} paddingY={1}>
          <Svg
            source={extrasSvg(sys, ctx)}
            alt={`context ${ctx.pct === undefined ? '—' : Math.round(ctx.pct)}%, network down ${rate(sys.netIn)}/s up ${rate(sys.netOut)}/s${sys.batt === undefined ? '' : `, battery ${sys.batt.pct}%`}`}
          />
        </Box>
        <Box borderStyle="round" borderColor={LINE} paddingX={1} paddingY={1} flexDirection="column" gap={0.5}>
          <Svg source={deskSvg(desk.state)} alt={`Claude is ${desk.state}`} />
          {desk.state === 'working' ? (
            <Box flexDirection="row" justifyContent="space-between">
              <Text size="caption" bold color={deskColor(desk.state)}>
                {`● ${DESK_LABEL.working}`}
              </Text>
              <Text size="caption" dimColor>
                {desk.tool}
              </Text>
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  })
}
