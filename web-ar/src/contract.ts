export type Point = [number, number, number]
export type Quad = [number, number, number, number]
export type Source = 'demo' | 'recorded' | 'unity' | 'robotstudio' | 'physical'
export type Workspace = { min: Point; max: Point }
type Payloads = {
  session: { source: Source; frame: 'abb-base'; units: 'meters'; workspace: Workspace | null }
  stroke: {
    strokeId: string; branchLevel: number; points: Point[]
    startWidth: number; endWidth: number; startColor: Quad; endColor: Quad
  }
  ai_state: { mood: string | null; thought: string | null; headingDegrees: number | null; position: Point | null }
  robot_target: { position: Point; rotation: Quad; stage: 'validated' | 'transmitted' }
  robot_feedback: {
    position: Point | null; rotation: Quad | null; source: 'robotstudio' | 'physical'
    ageMs: number | null; valid: boolean
  }
  robot_status: {
    connectionState: string; transmissionEnabled: boolean; targetInsideWorkspace: boolean
    holdingLastTarget: boolean; rejectionReason: string | null
  }
}

export type EventType = keyof Payloads
export type EventOf<T extends EventType> = {
  version: 1; sessionId: string; sequence: number; timestampMs: number; type: T; data: Payloads[T]
}
export type SessionEvent = { [T in EventType]: EventOf<T> }[EventType]
export type Snapshot = {
  type: 'snapshot'; sessionId: string | null; lastSequence: number; events: SessionEvent[]
}

export const HISTORY_LIMIT = 256
export const ART_BYTES_LIMIT = 12 * 1024 * 1024

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const natural = (value: unknown) => finite(value) && Number.isSafeInteger(value) && value >= 0
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= 4096
const id = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 128
const tuple = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every(finite)
const point = (value: unknown): value is Point => tuple(value, 3)
const rgba = (value: unknown) => tuple(value, 4) && value.every(channel => channel >= 0 && channel <= 1)
const quat = (value: unknown) => tuple(value, 4) && Math.abs(Math.hypot(...value) - 1) < 0.01
const nonnegative = (value: unknown) => finite(value) && value >= 0
const sources: readonly unknown[] = ['demo', 'recorded', 'unity', 'robotstudio', 'physical'] satisfies Source[]

export function parseEvent(value: unknown): SessionEvent {
  if (object(value) && value.version === 1 && id(value.sessionId) &&
      natural(value.sequence) && nonnegative(value.timestampMs) && object(value.data) &&
      (value.sequence === 0) === (value.type === 'session') && validData(value.type, value.data)) {
    return value as SessionEvent
  }
  throw new Error('Invalid version 1 event or payload.')
}

function validData(type: unknown, data: Record<string, unknown>): boolean {
  const { position, rotation } = data
  switch (type) {
    case 'session': {
      const { workspace } = data
      if (!sources.includes(data.source) || data.frame !== 'abb-base' || data.units !== 'meters') return false
      if (workspace === null) return true
      if (!object(workspace)) return false
      const { min, max } = workspace
      return point(min) && point(max) && min.every((value, axis) => value <= max[axis])
    }
    case 'stroke':
      return id(data.strokeId) && natural(data.branchLevel) && Array.isArray(data.points) &&
        data.points.length >= 2 && data.points.every(point) &&
        nonnegative(data.startWidth) && nonnegative(data.endWidth) && rgba(data.startColor) && rgba(data.endColor)
    case 'ai_state':
      return (data.mood === null || isText(data.mood)) && (data.thought === null || isText(data.thought)) &&
        (data.headingDegrees === null || finite(data.headingDegrees)) && (position === null || point(position))
    case 'robot_target':
      return point(position) && quat(rotation) && (data.stage === 'validated' || data.stage === 'transmitted')
    case 'robot_feedback':
      return (position === null || point(position)) && (rotation === null || quat(rotation)) &&
        (data.ageMs === null || nonnegative(data.ageMs)) && (data.source === 'robotstudio' || data.source === 'physical') &&
        typeof data.valid === 'boolean'
    case 'robot_status':
      return id(data.connectionState) && typeof data.transmissionEnabled === 'boolean' &&
        typeof data.targetInsideWorkspace === 'boolean' && typeof data.holdingLastTarget === 'boolean' &&
        (data.rejectionReason === null || isText(data.rejectionReason))
    default:
      return false
  }
}

export function parseBatch(value: unknown): SessionEvent[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Expected a nonempty array of events.')
  return value.map((event, index) => {
    try {
      return parseEvent(event)
    } catch {
      throw new Error(`Invalid event at index ${index}.`)
    }
  })
}

export function orderedAfter(previous: SessionEvent, next: SessionEvent, contiguous: boolean) {
  return previous.sessionId === next.sessionId && next.timestampMs >= previous.timestampMs &&
    (contiguous ? next.sequence === previous.sequence + 1 : next.sequence > previous.sequence)
}

export function matchesSource(session: EventOf<'session'>, event: SessionEvent) {
  return event.type !== 'robot_feedback' || session.data.source === 'recorded' || session.data.source === event.data.source
}

export function parseRecording(value: unknown) {
  const events = parseBatch(value)
  const session = events[0]
  if (session.type !== 'session' || events.some((event, index) =>
    !matchesSource(session, event) || (index > 0 && !orderedAfter(events[index - 1], event, true)))) {
    throw new Error('A recording must contain one session with contiguous sequences and monotonic timestamps.')
  }
  return events
}

export function parseSnapshot(value: unknown): Snapshot {
  if (object(value) && value.type === 'snapshot' && Array.isArray(value.events)) {
    if (value.sessionId === null && value.lastSequence === -1 && value.events.length === 0) {
      return { type: 'snapshot', sessionId: null, lastSequence: -1, events: [] }
    }
    const events = parseBatch(value.events)
    const session = events[0]
    const last = events[events.length - 1]
    if (session.type === 'session' && session.sessionId === value.sessionId &&
        last.sequence === value.lastSequence &&
        events.every((event, index) => matchesSource(session, event) &&
          (index === 0 || orderedAfter(events[index - 1], event, false)))) {
      return { type: 'snapshot', sessionId: session.sessionId, lastSequence: last.sequence, events }
    }
  }
  throw new Error('Invalid relay snapshot.')
}
