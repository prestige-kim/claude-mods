import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'lab-monitor',
  component: 'Pane',
  requestId: 'lab-monitor',
  props: {
    title: 'Lab Monitor',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const NOW = Date.parse('2026-12-09T12:00:00.000Z')
const LIMITS = {
  five: { pct: 93, resetsAt: '2026-12-09T12:42:00.000Z' },
  week: { pct: 41, resetsAt: '2026-12-11T04:00:00.000Z' },
  at: NOW,
  now: NOW,
}
const SYS = {
  cpu: 66, user: 49, sys: 17, load: 6.8, cpuHist: [10, 30, 66], memHist: [70, 75, 81],
  app: 7.4, wired: 2.9, comp: 2.6, total: 16, pressure: 1, swap: 2.1, cores: 10,
  netIn: 1_240_000, netOut: 340_000,
  top: [{ name: 'Claude', cpu: 41 }, { name: 'WindowServer', cpu: 18 }, { name: 'node', cpu: 7 }],
  batt: { pct: 78, isCharging: true, onPower: true }, thermal: 0, at: NOW,
}
const DESK = { state: 'working', tool: 'Edit' }
const CTX = { pct: 62, tokens: 124_000, window: 200_000 }

test('desktop draws the gauges, the history and the usage strip', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) =>
    e.key === 'limits'
      ? { value: { value: { shape: 'limits-1', value: LIMITS }, version: 1 } }
      : e.key === 'sys'
        ? { value: { value: { shape: 'sys-3', value: SYS }, version: 1 } }
        : e.key === 'ctx'
          ? { value: { value: { shape: 'ctx-1', value: CTX }, version: 1 } }
          : e.key === 'desk'
            ? { value: { value: { shape: 'desk-1', value: DESK }, version: 1 } }
            : { value: { value: undefined, version: 0 } },
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  const alts = (await ui.findAll({ type: 'Svg' })).map(svg => String(svg.props.alt))
  expect(alts).toContain('CPU 66%, memory 12.9 of 16 GB')
  expect(alts).toContain('5-hour 93%, weekly 41%')
  expect(alts).toContain('context 62%, network down 1.2M/s up 340K/s, battery 78%')
  expect(alts).toContain('Claude is working')
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text.trim())
  expect(texts).toContain('● WORKING')
  expect(texts).toContain('Edit')
  await ui.unmount()
})

test('the terminal draws the rings, the chart and the usage strip in braille', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) =>
    e.key === 'limits'
      ? { value: { value: { shape: 'limits-1', value: LIMITS }, version: 1 } }
      : e.key === 'sys'
        ? { value: { value: { shape: 'sys-3', value: SYS }, version: 1 } }
        : e.key === 'ctx'
          ? { value: { value: { shape: 'ctx-1', value: CTX }, version: 1 } }
          : e.key === 'desk'
            ? { value: { value: { shape: 'desk-1', value: DESK }, version: 1 } }
            : { value: { value: undefined, version: 0 } },
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text.trim())
  expect(texts).toContain('66%')
  expect(texts).toContain('12.9G')
  expect(texts).toContain('93%')
  expect(texts).toContain('0:42')
  expect(texts).toContain('1d 16h')
  expect(texts).toContain('62%')
  expect(texts).toContain('124k/200k')
  expect(texts).toContain('1.2M')
  expect(texts).toContain('78%')
  expect(texts).toContain('Claude')
  expect(texts).toContain('41%')
  expect(texts).toContain('WORKING')
  expect(texts.some(t => /[▀▄█]/.test(t))).toBe(true)
  expect(texts.some(t => /[\u2801-\u28ff]/.test(t))).toBe(true)
  await ui.unmount()
})

test('the minimized widget is one glance drawing', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) =>
    e.key === 'limits'
      ? { value: { value: { shape: 'limits-1', value: LIMITS }, version: 1 } }
      : e.key === 'sys'
        ? { value: { value: { shape: 'sys-3', value: SYS }, version: 1 } }
        : e.key === 'ctx'
          ? { value: { value: { shape: 'ctx-1', value: CTX }, version: 1 } }
          : e.key === 'desk'
            ? { value: { value: { shape: 'desk-1', value: DESK }, version: 1 } }
            : { value: { value: undefined, version: 0 } },
  )
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget' }, surface: 'desktop' })

  expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('CPU 66%, memory 81%')
  await ui.unmount()
})

test('with no reading yet, every surface still draws', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect(await ui.find({ type: 'Text' })).toBeDefined()
    await ui.unmount()
  }
})

const CELL = { plugin: 'lab-monitor', component: 'AbovePrompt', requestId: 'band', props: { hasSurvey: false } } as const

test('the desk label shows only while Claude works', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) =>
    e.key === 'desk'
      ? { value: { value: { shape: 'desk-1', value: { state: 'idle', tool: '' } }, version: 1 } }
      : { value: { value: undefined, version: 0 } },
  )
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text.trim())
    expect(texts.some(t => /IDLE|WORKING|WAITING/.test(t))).toBe(false)
    await ui.unmount()
  }
})

test('desktop always has a reopen button above the prompt, the terminal none', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const desk = await $.ui.mount({ ...CELL, surface: 'desktop' } as never)
  expect((await desk.find({ type: 'Button', text: /▦/ }))?.text).toContain('▦')
  await desk.unmount()

  const term = await $.ui.mount({ ...CELL, surface: 'terminal' } as never)
  expect(await term.find({ type: 'Button', text: /▦/ })).toBeUndefined()
  await term.unmount()
})
