export type Sys = {
  cpu: number
  user: number
  sys: number
  load: number
  cpuHist: number[]
  memHist: number[]
  app: number
  wired: number
  comp: number
  total: number
  pressure: 0 | 1 | 2
  swap: number
  cores: number
  netIn: number
  netOut: number
  top: Proc[]
  batt?: Batt
  thermal: 0 | 1
  at: number
}

export type Proc = { name: string; cpu: number }
export type Batt = { pct: number; isCharging: boolean; onPower: boolean }
export type Desk = { state: 'working' | 'waiting' | 'idle'; tool: string }
export type Ctx = { pct?: number; tokens?: number; window: number }

export type Limit = { pct: number; resetsAt?: string }
export type Limits = { five?: Limit; week?: Limit; at: number; now: number }

declare module 'claude-code' {
  interface PluginState {
    'lab-monitor': { sys: Shaped<Sys>; limits: Shaped<Limits>; ctx: Shaped<Ctx>; desk: Shaped<Desk>; deskFrame: number; isOpen: boolean }
  }
}
