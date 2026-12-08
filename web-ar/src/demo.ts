import type { EventOf, EventType, Point, Quad, SessionEvent } from './contract.ts'

const sessionId = 'wanderer-demo-01'
const events: SessionEvent[] = []

function add<T extends EventType>(timestampMs: number, type: T, data: EventOf<T>['data']) {
  events.push({ version: 1, sessionId, sequence: events.length, timestampMs, type, data } as SessionEvent)
}

const palette: Quad[] = [
  [1, 0.43, 0.27, 1], [1, 0.71, 0.43, 1], [0.99, 0.87, 0.68, 1],
  [0.90, 0.49, 0.46, 1], [0.69, 0.73, 0.98, 1],
]
const round = (value: number) => Number(value.toFixed(5))
const width = (t: number) => 0.003 + 0.006 * (0.5 + 0.5 * Math.sin(t * 2.7))
function position(t: number, branch = 0): Point {
  const lift = branch ? Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 1.5) / 5.4))) * branch : 0
  const sweep = t + lift * 0.4
  return [
    round(Math.cos(sweep) * (0.20 - 0.009 * t + 0.027 * lift)),
    round(0.135 * Math.sin(sweep * 1.26) - lift * 0.034),
    round(0.115 + 0.014 * t + 0.063 * Math.sin(sweep * 1.6) + lift * 0.043),
  ]
}
function color(t: number, alpha: number): Quad {
  const colorIndex = t / 8 * (palette.length - 1)
  const a = palette[Math.floor(colorIndex)]
  const b = palette[Math.ceil(colorIndex)]
  const f = colorIndex % 1
  return [round(a[0] + (b[0] - a[0]) * f), round(a[1] + (b[1] - a[1]) * f),
    round(a[2] + (b[2] - a[2]) * f), alpha]
}

add(0, 'session', { source: 'demo', frame: 'abb-base', units: 'meters',
  workspace: { min: [-0.23, -0.21, 0.02], max: [0.23, 0.19, 0.34] } })
add(0, 'ai_state', { mood: 'Curiosity', thought: 'Following the rise of the terrain.', headingDegrees: 45, position: position(0) })
add(0, 'robot_status', { connectionState: 'disconnected', transmissionEnabled: false,
  targetInsideWorkspace: true, holdingLastTarget: false, rejectionReason: null })

for (let i = 0; i < 64; i++) {
  const start = i / 8
  const end = (i + 1) / 8
  const time = 65 * (i + 1)
  for (const branchLevel of i >= 12 && i < 56 ? [0, 1, 2] : [0]) {
    const alpha = [1, 0.74, 0.53][branchLevel]
    const widthScale = [1, 0.56, 0.33][branchLevel]
    const points = Array.from({ length: 5 }, (_, sample) => position(start + (end - start) * sample / 4, branchLevel))
    add(time, 'stroke', { strokeId: `demo-${i}-${branchLevel}`, branchLevel, points,
      startWidth: round(width(start) * widthScale), endWidth: round(width(end) * widthScale),
      startColor: color(start, alpha), endColor: color(end, alpha) })
  }
  if (i % 3 === 0) {
    add(time, 'robot_target', { position: position(end), rotation: [0, 0, 0, 1], stage: 'validated' })
  }
}

export const demoEvents = events
