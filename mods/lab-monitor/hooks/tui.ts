// Terminal drawings for Lab Monitor: braille-dot rings and charts that match
// the desktop layout. Each line is a list of colored runs, drawn as a row of
// Text elements (never nested Text, which a terminal may break apart).

export type Run = { text: string; color?: string; bg?: string; bold?: boolean; dim?: boolean }
export type Line = Run[]

// Braille: each cell is 2 dots wide and 4 tall.
const BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const

type Grid = { w: number; h: number; bits: number[]; color: (string | undefined)[]; rank: number[] }

function grid(cols: number, rows: number): Grid {
  return { w: cols, h: rows, bits: new Array(cols * rows).fill(0), color: new Array(cols * rows).fill(undefined), rank: new Array(cols * rows).fill(-1) }
}

// Sets a dot; a cell takes the color of its highest-ranked dot.
function dot(g: Grid, px: number, py: number, color: string | undefined, rank: number) {
  const x = Math.floor(px)
  const y = Math.floor(py)
  if (x < 0 || y < 0 || x >= g.w * 2 || y >= g.h * 4) {
    return
  }
  const i = Math.floor(y / 4) * g.w + Math.floor(x / 2)
  g.bits[i] = (g.bits[i] ?? 0) | (BITS[y % 4]?.[x % 2] ?? 0)
  if (rank > (g.rank[i] ?? -1)) {
    g.rank[i] = rank
    g.color[i] = color
  }
}

function lines(g: Grid, overlay?: (row: number) => { at: number; runs: Run[] } | undefined): Line[] {
  const out: Line[] = []
  for (let r = 0; r < g.h; r++) {
    const runs: Run[] = []
    const push = (text: string, color: string | undefined, dim: boolean) => {
      const last = runs[runs.length - 1]
      if (last !== undefined && last.color === color && Boolean(last.dim) === dim && last.bold !== true) {
        last.text += text
      } else {
        runs.push({ text, color, dim })
      }
    }
    const over = overlay?.(r)
    let width = 0
    for (let c = 0; c < g.w; c++) {
      if (over !== undefined && c === over.at) {
        for (const run of over.runs) {
          runs.push({ ...run })
          width += run.text.length
        }
      }
      if (over !== undefined && c >= over.at && c < over.at + over.runs.reduce((n, run) => n + run.text.length, 0)) {
        continue
      }
      const i = r * g.w + c
      const bits = g.bits[i] ?? 0
      const color = g.color[i]
      push(bits === 0 ? ' ' : String.fromCharCode(0x2800 + bits), color, color === undefined)
      width += 1
    }
    out.push(runs)
  }
  return out
}

export type Arc = { from: number; to: number; color: string }

// A ring of `cols` x `rows` cells, filled clockwise from the top by `arcs`
// (percent ranges), with up to two centered labels inside.
export function ring(cols: number, rows: number, arcs: Arc[], center: Run[], label: Run[]): Line[] {
  const g = grid(cols, rows)
  const cx = cols
  const cy = rows * 2
  const rOut = Math.min(cols, rows * 2) - 0.5
  const rIn = rOut - Math.max(3, rOut * 0.28)
  for (let y = 0; y < rows * 4; y++) {
    for (let x = 0; x < cols * 2; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const d = Math.hypot(dx, dy)
      if (d > rOut || d < rIn) {
        continue
      }
      const pct = ((Math.atan2(dx, -dy) / (2 * Math.PI)) * 100 + 100) % 100
      const arc = arcs.find(a => pct >= a.from && pct < a.to)
      if (arc !== undefined) {
        dot(g, x, y, arc.color, 2)
      } else if ((x + y) % 2 === 0) {
        dot(g, x, y, undefined, 0) // the track: every other dot, dim
      }
    }
  }
  const width = (runs: Run[]) => runs.reduce((n, run) => n + run.text.length, 0)
  const mid = Math.floor(rows / 2) - 1

  return lines(g, row => {
    const runs = row === mid ? center : row === mid + 1 ? label : undefined
    if (runs === undefined || runs.length === 0) {
      return undefined
    }
    return { at: Math.max(0, Math.floor((cols - width(runs)) / 2)), runs }
  })
}

// History: `area` filled from the bottom, `line` drawn over it.
export function chart(cols: number, rows: number, area: number[], areaColor: string, line: number[], lineColor: string, keep: number): Line[] {
  const g = grid(cols, rows)
  const W = cols * 2
  const H = rows * 4
  const at = (data: number[], x: number) => {
    const start = keep - data.length
    const pos = (x / (W - 1)) * (keep - 1) - start
    if (pos < 0 || data.length === 0) {
      return undefined
    }
    const i = Math.min(data.length - 1, Math.floor(pos))
    const j = Math.min(data.length - 1, i + 1)
    const t = pos - i
    return (data[i] ?? 0) * (1 - t) + (data[j] ?? 0) * t
  }
  for (let x = 0; x < W; x++) {
    const a = at(area, x)
    if (a !== undefined) {
      const top = H - (a / 100) * H
      for (let y = Math.max(0, Math.floor(top)); y < H; y++) {
        dot(g, x, y, areaColor, 1)
      }
    }
    const l = at(line, x)
    if (l !== undefined) {
      dot(g, x, Math.min(H - 1, H - (l / 100) * H), lineColor, 2)
    }
  }
  return lines(g)
}

// A thin meter: used part bold, the rest dim, a mark where time stands.
export function meter(width: number, pct: number, color: string, mark?: number): Run[] {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * width)
  const markAt = mark === undefined ? -1 : Math.min(width - 1, Math.floor((mark / 100) * width))
  const runs: Run[] = []
  for (let i = 0; i < width; i++) {
    const run: Run = i === markAt ? { text: '┃' } : i < filled ? { text: '━', color } : { text: '─', dim: true }
    const last = runs[runs.length - 1]
    if (last !== undefined && last.color === run.color && last.dim === run.dim && last.text !== '┃' && run.text !== '┃') {
      last.text += run.text
    } else {
      runs.push(run)
    }
  }
  return runs
}
