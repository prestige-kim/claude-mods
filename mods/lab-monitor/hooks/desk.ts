// The lab desk under the dashboard: a small pixel character who types while
// Claude works, waits with a "?" while Claude waits on you, and tips the chair
// back to doze while idle.
//
// Desktop: one SVG per state whose motion is pure CSS animation, so the
// dashboard does no work per frame; the picture changes only when the state
// does. Terminal: four half-block frames per state, two pixels per cell.

import type { Line, Run } from './tui'

export type DeskState = 'working' | 'waiting' | 'idle'

const W = 46
const H = 24
const SX = 25 // screen: x 25..38, y 3..10
const SR = 38
const LEFT_BLANK = 3 // columns 0..2 are empty in every frame

const LIGHT = {
  skin: '#f6dcc6', skinD: '#e2bfa6', hair: '#4a3d63', spark: '#e0962f', eye: '#2a2338', blush: '#f3a3a3',
  hood: '#d97757', hoodD: '#b85f42', pants: '#4a425d', shoe: '#272135',
  chair: '#a99be0', chairD: '#7a6aa8', desk: '#cfc4e3', deskD: '#a89cc4',
  frame: '#4a425d', screen: '#1d1a26', screenOff: '#2a2635', saver: '#6b6290',
  c1: '#a99be0', c2: '#36b487', c3: '#e0962f', cursor: '#ededf0',
  key: '#8a8a93', keyD: '#6e6e78', keyHi: '#ffffff', mug: '#e5587a', steam: '#b9b0cc', z: '#8b72d8', ask: '#e0962f',
}
type Key = keyof typeof LIGHT
const DARK: Record<Key, string> = {
  skin: '#f0d3bb', skinD: '#cfae96', hair: '#7d6cb5', spark: '#f0a54a', eye: '#141219', blush: '#e88f9a',
  hood: '#d97757', hoodD: '#a9573c', pants: '#3a3448', shoe: '#1a1720',
  chair: '#5b4f8a', chairD: '#3d3560', desk: '#2c2933', deskD: '#1e1c24',
  frame: '#3d3948', screen: '#08070c', screenOff: '#121018', saver: '#4d4570',
  c1: '#9d8cf0', c2: '#4fcf9c', c3: '#f0a54a', cursor: '#ededf0',
  key: '#5c5966', keyD: '#46434f', keyHi: '#ededf0', mug: '#f0708f', steam: '#4a4655', z: '#9d8cf0', ask: '#f0a54a',
}
const KEYS = Object.keys(LIGHT) as Key[]

type Cell = Key | null
type Grid = Cell[][]
type Painter = {
  px: (x: number, y: number, k: Key) => void
  rect: (x: number, y: number, w: number, h: number, k: Key) => void
  line: (x0: number, y0: number, x1: number, y1: number, k: Key, th?: number) => void
}

const blank = (): Grid => Array.from({ length: H }, () => new Array<Cell>(W).fill(null))
function painter(g: Grid): Painter {
  const px = (x: number, y: number, k: Key) => {
    const row = g[y]
    if (row !== undefined && x >= 0 && x < W) row[x] = k
  }
  const rect = (x: number, y: number, w: number, h: number, k: Key) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(x + i, y + j, k)
  }
  const line = (x0: number, y0: number, x1: number, y1: number, k: Key, th = 1) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= n; i++) rect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), 1, th, k)
  }
  return { px, rect, line }
}
function draw(fn: (p: Painter) => void): Grid {
  const g = blank()
  fn(painter(g))
  return g
}

// ---------- the scene ----------

type Token = readonly [indent: number, a: number, ka: Key, b: number, kb: Key]
const CODE: readonly Token[] = [
  [0, 4, 'c1', 6, 'c2'], [2, 6, 'c2', 3, 'c3'], [2, 3, 'c3', 7, 'c1'], [4, 8, 'c1', 0, 'c1'],
  [4, 5, 'c2', 4, 'c3'], [2, 2, 'c1', 0, 'c1'], [0, 6, 'c3', 5, 'c2'], [2, 9, 'c1', 0, 'c1'],
  [4, 3, 'c2', 6, 'c1'], [2, 7, 'c3', 2, 'c2'],
]
const Z_SMALL = ['###', '..#', '#..', '###']
const Z_BIG = ['####', '..#.', '.#..', '####']
const ASK = ['.##.', '#..#', '..#.', '.#..', '....', '.#..']

function glyph(p: Painter, x: number, y: number, rows: readonly string[], k: Key) {
  rows.forEach((r, j) => [...r].forEach((c, i) => c === '#' && p.px(x + i, y + j, k)))
}

function furniture(p: Painter, keyboardX: number) {
  p.rect(14, 15, 32, 1, 'desk'); p.rect(14, 16, 32, 1, 'deskD')
  p.rect(16, 17, 2, 7, 'deskD'); p.rect(42, 17, 2, 7, 'deskD')
  p.rect(24, 2, 16, 10, 'frame'); p.rect(SX, 3, 14, 8, 'screen')
  p.rect(31, 12, 2, 2, 'frame'); p.rect(29, 14, 6, 1, 'frame')
  p.rect(40, 12, 2, 3, 'mug'); p.px(42, 13, 'mug')
  for (let i = 0; i < 9 && keyboardX + i < 29; i++) p.px(keyboardX + i, 14, i % 2 ? 'keyD' : 'key')
}

function head(p: Painter, x: number, y: number, isAsleep: boolean) {
  p.rect(x + 1, y + 1, 5, 1, 'hair'); p.rect(x, y + 2, 7, 1, 'hair')
  p.rect(x + 1, y + 3, 5, 1, 'skin'); p.rect(x, y + 3, 2, 1, 'hair')
  p.rect(x, y + 4, 7, 4, 'skin'); p.rect(x, y + 4, 1, 2, 'hair')
  p.rect(x + 1, y + 8, 5, 1, 'skin')
  p.px(x + 3, y, 'hair'); p.rect(x + 3, y - 2, 2, 2, 'spark')
  if (isAsleep) p.rect(x + 4, y + 5, 2, 1, 'eye')
  else p.rect(x + 5, y + 4, 1, 2, 'eye')
  p.px(x + 4, y + 6, 'blush')
}

// beat 0: near hand down, 1: far hand down, 2: both up
function seated(p: Painter, beat: 0 | 1 | 2) {
  p.rect(3, 8, 2, 11, 'chair'); p.rect(3, 18, 10, 2, 'chair')
  p.rect(7, 20, 2, 3, 'chairD'); p.rect(4, 23, 8, 1, 'chairD')
  p.rect(9, 17, 12, 1, 'pants'); p.rect(19, 17, 2, 6, 'pants'); p.rect(19, 23, 3, 1, 'shoe')
  p.rect(9, 11, 7, 6, 'hood'); p.rect(9, 11, 1, 6, 'hoodD')
  head(p, 10, 2, false)
  furniture(p, 18)
  p.rect(15, 12, 6, 1, 'hoodD')
  if (beat === 1) {
    p.px(21, 13, 'hoodD'); p.rect(22, 14, 2, 1, 'skinD'); p.px(24, 14, 'keyHi')
  } else {
    p.rect(21, 13, 2, 1, 'skinD')
  }
  p.rect(14, 13, 4, 1, 'hood')
  if (beat === 0) {
    p.px(18, 13, 'hood'); p.rect(19, 14, 2, 1, 'skin'); p.px(18, 14, 'keyHi')
  } else {
    p.rect(18, 13, 2, 1, 'skin')
  }
}

// Four lines of code; the bottom one shown up to `typed` (0..1), cursor at its end.
function code(p: Painter, offset: number, typed: number, hasCursor: boolean) {
  for (let i = 0; i < 4; i++) {
    const [ind, a, ka, b, kb] = CODE[(i + offset) % CODE.length] ?? CODE[0]!
    const y = 4 + i * 2
    const x = SX + 1 + ind
    const total = a + (b > 0 ? b + 1 : 0)
    const shown = i === 3 ? Math.round(total * typed) : total
    for (let k = 0; k < shown && x + k <= SR; k++) {
      if (k < a) p.px(x + k, y, ka)
      else if (k > a) p.px(x + k, y, kb)
    }
    if (i === 3 && hasCursor) p.px(Math.min(SR, x + shown), y, 'cursor')
  }
}

const OX = 4
const backX = (y: number) => OX + 4 - Math.round((17 - y) * 0.42)
function reclined(p: Painter, dy: number) {
  p.rect(OX + 7, 20, 2, 3, 'chairD'); p.rect(OX + 4, 23, 8, 1, 'chairD')
  p.rect(OX + 5, 18, 8, 2, 'chair')
  for (let y = 6; y <= 18; y++) p.rect(backX(y), y, 2, 1, 'chair')
  for (let y = 9 + dy; y <= 17; y++) {
    const x = backX(Math.min(17, y - dy)) + 2
    p.rect(x, y, 6, 1, 'hood'); p.px(x, y, 'hoodD')
  }
  const hx = backX(4) + 1
  const hy = 1 + dy
  p.line(hx + 7, hy + 9, hx + 7, hy + 1, 'hood'); p.line(hx + 8, hy + 8, hx + 8, hy + 2, 'hoodD')
  p.rect(hx + 5, hy - 1, 3, 2, 'hood')
  head(p, hx, hy, true)
  p.px(hx - 1, hy + 3, 'skin'); p.px(hx - 1, hy + 4, 'skin')
  furniture(p, 22)
  p.rect(SX, 3, 14, 8, 'screenOff')
  p.line(OX + 9, 17, 19, 13, 'pants', 2)
  p.rect(19, 13, 3, 2, 'shoe'); p.rect(21, 12, 2, 2, 'shoe')
}

// ---------- terminal: four frames per state ----------

function frame(state: DeskState, f: number): Grid {
  return draw(p => {
    if (state === 'working') {
      seated(p, f % 2 === 0 ? 0 : 1)
      code(p, Math.floor(f / 4), ((f % 4) + 1) / 4, true)
    } else if (state === 'waiting') {
      seated(p, 2)
      code(p, 0, 1, f % 2 === 0)
      if (f % 2 === 0) glyph(p, 18, 0, ASK, 'ask')
    } else {
      const dy = f % 2 === 1 ? -1 : 0
      reclined(p, dy)
      p.px([28, 31, 34, 31][f % 4] ?? 28, [5, 7, 8, 6][f % 4] ?? 5, 'saver')
      glyph(p, 15, 3 + dy, Z_SMALL, 'z')
      if (f % 4 >= 2) glyph(p, 18, dy, Z_BIG, 'z')
    }
    p.px(f % 2 ? 41 : 40, 10, 'steam'); p.px(f % 2 ? 40 : 41, 9, 'steam')
  })
}

// Half blocks: the top pixel is the glyph's color, the bottom its background.
// `cols` crops the chair side when the pane is narrow.
export function deskRows(state: DeskState, f: number, cols: number): Line[] {
  const g = frame(state, f)
  // The picture spans x 3..45. Narrower than the grid: drop the blank left
  // margin first, then the desk's far end, never the character.
  const from = Math.min(LEFT_BLANK, Math.max(0, W - cols))
  const to = Math.min(W, from + cols)
  const pad = Math.max(0, Math.floor((cols - W) / 2))
  const rows: Line[] = []
  for (let r = 0; r < H / 2; r++) {
    const runs: Run[] = pad > 0 ? [{ text: ' '.repeat(pad) }] : []
    for (let x = from; x < to; x++) {
      const t = g[2 * r]?.[x] ?? null
      const b = g[2 * r + 1]?.[x] ?? null
      // A cell's background fills its whole height, line spacing included,
      // where a block glyph stops at the font's box: so a filled pixel pair is
      // painted as background, and terminals with loose line spacing show no
      // stripes between rows.
      const cell: Run =
        t === null && b === null
          ? { text: ' ' }
          : t === null
            ? { text: '▄', color: DARK[b!] }
            : b === null
              ? { text: '▀', color: DARK[t] }
              : b === t
                ? { text: ' ', bg: DARK[t] }
                : { text: '▀', color: DARK[t], bg: DARK[b] }
      const last = runs[runs.length - 1]
      if (last !== undefined && last.color === cell.color && last.bg === cell.bg && cell.text === last.text[0]) {
        last.text += cell.text
      } else {
        runs.push(cell)
      }
    }
    rows.push(runs)
  }
  return rows
}

// ---------- desktop: CSS-animated SVG ----------

function rects(g: Grid): string {
  let s = ''
  for (let y = 0; y < H; y++) {
    let x = 0
    while (x < W) {
      const k = g[y]?.[x] ?? null
      if (k === null) {
        x++
        continue
      }
      let e = x
      while (e + 1 < W && g[y]?.[e + 1] === k) e++
      s += `<rect x="${x}" y="${y}" width="${e - x + 1}" height="1" class="${k}"/>`
      x = e + 1
    }
  }
  return s
}
function dots(x: number, y: number, rows: readonly string[], k: Key): string {
  let s = ''
  rows.forEach((r, j) => [...r].forEach((c, i) => { if (c === '#') s += `<rect x="${x + i}" y="${y + j}" width="1" height="1" class="${k}"/>` }))
  return s
}

// Colors as classes: the light set, swapped for the dark set when the app is dark.
const PALETTE_CSS =
  KEYS.map(k => `.${k}{fill:${LIGHT[k]}}`).join('') +
  `@media (prefers-color-scheme:dark){${KEYS.map(k => `.${k}{fill:${DARK[k]}}`).join('')}}`
const STEAM = `<g class="st"><rect x="40" y="10" width="1" height="1" class="steam"/><rect x="41" y="8" width="1" height="1" class="steam"/></g>`
const STEAM_CSS = `.st{animation:st 2.6s ease-in infinite}@keyframes st{0%{opacity:0;transform:translateY(1px)}30%{opacity:1}100%{opacity:0;transform:translateY(-3px)}}`
const LINE_S = 1.6

function codeList(): string {
  let s = ''
  for (let i = 0; i < CODE.length * 2; i++) {
    const [ind, a, ka, b, kb] = CODE[i % CODE.length] ?? CODE[0]!
    const y = 4 + i * 2
    const x = SX + 1 + ind
    s += `<rect x="${x}" y="${y}" width="${Math.min(a, SR + 1 - x)}" height="1" class="${ka}"/>`
    if (b > 0) s += `<rect x="${x + a + 1}" y="${y}" width="${Math.max(0, Math.min(b, SR + 1 - (x + a + 1)))}" height="1" class="${kb}"/>`
  }
  return s
}

function svgOf(state: DeskState): string {
  const css: string[] = [PALETTE_CSS, STEAM_CSS]
  let s = ''
  if (state === 'working') {
    // four typing poses, a quarter of the beat each
    ;([0, 2, 1, 2] as const).forEach((beat, i) => {
      s += `<g class="tp" style="animation-delay:${(-i * 0.18).toFixed(2)}s">${rects(draw(p => seated(p, beat)))}</g>`
    })
    css.push(`.tp{opacity:0;animation:tp .72s steps(1) infinite}@keyframes tp{0%{opacity:1}25%{opacity:0}}`)
    // code steps up a line at a time while a mask slides off the newest line
    s += `<defs><clipPath id="scr"><rect x="${SX}" y="3" width="14" height="8"/></clipPath></defs>`
    s += `<g clip-path="url(#scr)"><g class="code">${codeList()}</g>`
    s += `<g class="type"><rect x="${SX}" y="10" width="15" height="1" class="screen"/><rect x="${SX}" y="10" width="1" height="1" class="cursor"/></g></g>`
    css.push(
      `.code{animation:sc ${LINE_S * CODE.length}s steps(${CODE.length}) infinite}@keyframes sc{to{transform:translateY(-${CODE.length * 2}px)}}`,
      `.type{animation:ty ${LINE_S}s steps(12) infinite}@keyframes ty{to{transform:translateX(13px)}}`,
    )
    s += `<rect class="glow c1" x="15" y="5" width="2" height="5"/>`
    css.push(`.glow{opacity:.16;animation:gl ${LINE_S}s steps(2) infinite}@keyframes gl{50%{opacity:.3}}`)
    for (const [x, d] of [[20, 0], [23, 0.27], [18, 0.5], [25, 0.11]] as const) {
      s += `<rect class="sp keyHi" style="animation-delay:${d}s" x="${x}" y="13" width="1" height="1"/>`
    }
    css.push(`.sp{opacity:0;animation:sp .72s steps(3) infinite}@keyframes sp{0%{opacity:.9;transform:translateY(0)}60%{opacity:.4;transform:translateY(-2px)}100%{opacity:0;transform:translateY(-3px)}}`)
  } else if (state === 'waiting') {
    s += rects(draw(p => { seated(p, 2); code(p, 0, 1, false) }))
    s += `<rect class="blink cursor" x="${SX + 1 + 4 + 8 + 1}" y="10" width="1" height="1"/>`
    s += `<g class="ask">${dots(18, 0, ASK, 'ask')}</g>`
    css.push(
      `.blink{animation:bl 1s steps(1) infinite}@keyframes bl{50%{opacity:0}}`,
      `.ask{animation:ask 1.4s ease-in-out infinite}@keyframes ask{50%{transform:translateY(-1px)}}`,
    )
  } else {
    s += `<g class="ba">${rects(draw(p => reclined(p, 0)))}</g><g class="bb">${rects(draw(p => reclined(p, -1)))}</g>`
    css.push(`.ba{animation:ba 3.4s steps(1) infinite}.bb{opacity:0;animation:bb 3.4s steps(1) infinite}@keyframes ba{50%{opacity:0}}@keyframes bb{50%{opacity:1}}`)
    s += `<rect class="sv saver" x="27" y="5" width="1" height="1"/>`
    css.push(`.sv{animation:sv 10s steps(1) infinite}@keyframes sv{25%{transform:translate(6px,2px)}50%{transform:translate(9px,4px)}75%{transform:translate(3px,3px)}}`)
    for (const [x, y, rows, d] of [[15, 4, Z_SMALL, 0], [18, 1, Z_SMALL, 1.3], [21, -2, Z_BIG, 2.6]] as const) {
      s += `<g class="zz" style="animation-delay:${d}s">${dots(x, y, rows, 'z')}</g>`
    }
    css.push(`.zz{opacity:0;animation:zz 3.9s linear infinite}@keyframes zz{0%{opacity:0;transform:translate(0,2px)}20%{opacity:.95}80%{opacity:.55}100%{opacity:0;transform:translate(2px,-3px)}}`)
  }
  s += STEAM
  css.push(`@media (prefers-reduced-motion:reduce){*{animation:none!important}.tp,.bb,.zz{opacity:0}.tp:first-of-type{opacity:1}}`)
  const S = 7.8
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${(W * S).toFixed(0)}" height="${((H + 3) * S).toFixed(0)}" viewBox="0 -3 ${W} ${H + 3}" shape-rendering="crispEdges"><style>${css.join('')}</style>${s}</svg>`
}

// Built once per state; the drawings never change, only which one is shown.
const SVGS = new Map<DeskState, string>()
export function deskSvg(state: DeskState): string {
  let svg = SVGS.get(state)
  if (svg === undefined) {
    svg = svgOf(state)
    SVGS.set(state, svg)
  }
  return svg
}
