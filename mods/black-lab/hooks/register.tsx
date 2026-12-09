import type { EngineInterface, Register, ThemeMessageRule, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'
import { SCENE } from './scene'

// Black Lab: a computer lab. Day is soft lilac light over rows of monitors
// and server racks; night is a near-black lab lit by screens and a lamp.
const made = makeColors({
  label: 'Black Lab',
  roles: { accent: '#7b5cc4', danger: '#c2455e', success: '#2f8a68', warning: '#c98234', pro: '#4f7fc4' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#ebe6f3',
        'surface-1': '#f2eef8',
        'surface-2': '#f8f6fc',
        'surface-3': '#f8f6fc',
        'text-primary': '#272135',
        'text-secondary': '#4a425d',
        'text-muted': '#645b78',
      },
    },
  },
  dark: {
    roles: { accent: '#9d8cf0', danger: '#f0708f', success: '#4fcf9c', warning: '#f0a54a', pro: '#7fa8ff' },
    gray: {
      anchors: {
        'surface-0': '#0a0a0b',
        'surface-1': '#111113',
        'surface-2': '#17171a',
        'surface-3': '#1c1c20',
        'text-primary': '#ededf0',
        'text-secondary': '#c4c4ca',
        'text-muted': '#9a9aa3',
      },
    },
  },
})

const colors = made.theme
colors.inputs.light = {
  ...colors.inputs.light,
  'bg-user-message': '#ddd3f1',
  'text-user-message': '#272135',
  'bg-assistant-message': '#f8f6fc',
  'text-assistant-message': '#272135',
}
colors.inputs.dark = {
  ...colors.inputs.dark,
  'bg-user-message': '#232327',
  'text-user-message': '#ededf0',
  'bg-assistant-message': '#111113',
  'text-assistant-message': '#ededf0',
}

const bubble: ThemeMessageRule = {
  backgroundColor: 'bg-user-message',
  color: 'text-user-message',
  radius: [18, 18, 6, 18],
  paddingX: 16,
  paddingY: 10,
  shadow: { x: 0, y: 2, blur: 10, color: '#00000022' },
}

const BASE: ThemeSetArgs = {
  colors,
  backdrop: { scene: 'black-lab', glass: { blur: 20, opacity: 0.72 } },
}

const STYLE: ThemeSetArgs['style'] = {
  Text: { lineHeight: 24 },
  Heading: { fontWeight: 'semibold', letterSpacing: 0.2 },
  UserMessage: bubble,
  AssistantMessage: {
    backgroundColor: 'bg-assistant-message',
    color: 'text-assistant-message',
    radius: 14,
    paddingX: 18,
    paddingY: 14,
    borderColor: 'surface-2',
    borderWidth: 1,
    shadow: { x: 0, y: 1, blur: 8, color: '#00000018' },
  },
  ToolUse: { backgroundColor: 'surface-1', radius: 10, paddingX: 10, paddingY: 4 },
}

type Mode = 'auto' | 'light' | 'dark'
const MODE_KEY = 'mode'

async function apply($: EngineInterface, mode: Mode) {
  const scheme = mode === 'auto' ? {} : { overrideColorScheme: mode }
  try {
    return await $.theme.set({ ...BASE, ...scheme, style: STYLE })
  } catch (error) {
    $.ui.log(String(error))
    return await $.theme.set({ ...BASE, ...scheme })
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // The terminal draws no look: stay silent there (no status, no command).
    const isTerminal = e.surface === 'terminal'
    if (!isTerminal) {
      const unpainted = made.problems.find(line => line.startsWith("Desktop won't paint"))
      if (unpainted !== undefined) {
        $.ui.log(unpainted, { to: 'debug' })
      }
      await $.command.register({
        name: 'black-lab',
        description: 'Black Lab theme mode: light, dark or auto (follow the app)',
      })
    }
    const stored = await $.store.get(MODE_KEY)
    const mode: Mode = stored === 'light' || stored === 'dark' ? stored : 'auto'
    await apply($, mode)

    return next(e)
  })

  on('command.run', { command: 'black-lab' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg !== 'light' && arg !== 'dark' && arg !== 'auto') {
      const now = (await $.store.get(MODE_KEY)) ?? 'auto'
      return { text: `Black Lab: ${String(now)}. Use /black-lab light, /black-lab dark or /black-lab auto.` }
    }
    await $.store.set(MODE_KEY, arg)
    await apply($, arg)

    return { text: `Black Lab set to ${arg}.` }
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.scene !== 'black-lab') {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="A computer lab: desks of glowing monitors, server racks and a city window" />
  })
}
