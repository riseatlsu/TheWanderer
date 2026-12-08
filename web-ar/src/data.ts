import { HISTORY_LIMIT, matchesSource, orderedAfter, parseEvent, parseSnapshot } from './contract.ts'
import type { EventOf, SessionEvent } from './contract.ts'

const FEEDBACK_MAX_AGE_MS = 500
const COMPARISON_WINDOW_MS = 100

export class Visualization {
  revision = 0
  session: EventOf<'session'> | undefined
  last: SessionEvent | undefined
  strokes: EventOf<'stroke'>[] = []
  targets: EventOf<'robot_target'>[] = []
  feedback: EventOf<'robot_feedback'> | undefined
  ai: EventOf<'ai_state'> | undefined
  status: EventOf<'robot_status'> | undefined
  timelineMs = 0
  private liveAnchor: { time: number; received: number } | undefined
  private feedbackFromStream = false

  clear() {
    this.revision++
    this.session = this.last = this.feedback = this.ai = this.status = undefined
    this.strokes = []
    this.targets = []
    this.timelineMs = 0
    this.liveAnchor = undefined
    this.feedbackFromStream = false
  }

  snapshot(value: unknown) {
    const snapshot = parseSnapshot(value)
    this.clear()
    for (const event of snapshot.events) this.append(event)
    this.timelineMs = this.last?.timestampMs ?? 0
  }

  receive(event: SessionEvent, receivedAt?: number) {
    if (event.type === 'session') {
      if (event.sessionId === this.session?.sessionId) return
      this.clear()
    } else {
      if (!this.session || !this.last || !matchesSource(this.session, event)) throw new Error('Missing session event.')
      if (event.sessionId === this.session.sessionId && event.sequence <= this.last.sequence) return
      if (!orderedAfter(this.last, event, true)) throw new Error('Live stream has a sequence gap.')
    }
    this.append(event)
    if (receivedAt !== undefined) {
      const now = this.liveAnchor ? this.liveAnchor.time + receivedAt - this.liveAnchor.received : event.timestampMs
      this.liveAnchor = { time: Math.max(now, event.timestampMs), received: receivedAt }
    }
    if (event.type === 'robot_feedback') this.feedbackFromStream = true
  }

  private append(event: SessionEvent) {
    this.last = event
    switch (event.type) {
      case 'session': this.session = event; break
      case 'stroke': this.strokes.push(event); break
      case 'ai_state': this.ai = event; break
      case 'robot_status': this.status = event; break
      case 'robot_feedback': this.feedback = event; break
      case 'robot_target':
        this.targets.push(event)
        if (this.targets.length > HISTORY_LIMIT) this.targets.shift()
        break
    }
  }

  feedbackState(live: boolean, connected: boolean, now = performance.now()) {
    const feedback = this.feedback
    if (!feedback?.data.valid || !feedback.data.position || feedback.data.ageMs === null) {
      return { label: 'Unavailable', sample: null, errorMm: null }
    }
    const { ageMs, position, source } = feedback.data
    const label = source === 'robotstudio' ? 'Simulated (RobotStudio)' : 'Physical GoFa'
    const captureTime = feedback.timestampMs - ageMs
    const timeline = live && this.liveAnchor ? this.liveAnchor.time + now - this.liveAnchor.received : this.timelineMs
    // Snapshots carry session-relative time but no transport age for historical samples.
    if ((live && (!connected || !this.feedbackFromStream)) || timeline - captureTime > FEEDBACK_MAX_AGE_MS) {
      return { label: `${label} · stale or historical`, sample: null, errorMm: null }
    }
    const target = this.targets.findLast(event => event.sequence < feedback.sequence &&
      event.data.stage === 'transmitted' && event.timestampMs <= captureTime)
    const errorMm = target && captureTime - target.timestampMs <= COMPARISON_WINDOW_MS
      ? Math.hypot(...target.data.position.map((coordinate, index) => coordinate - position[index])) * 1000
      : null
    return { label: live && this.session?.data.source !== 'recorded' ? label : `${label} · recording`, sample: feedback, errorMm }
  }
}

export function connectLive(model: Visualization, update: (status: string, connected: boolean) => void) {
  let stopped = false
  let socket: WebSocket
  let timer: ReturnType<typeof setTimeout>
  let wait = 500

  function connect() {
    update('Connecting…', false)
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(`${protocol}//${location.host}/ws`)
    let hasSnapshot = false
    socket.onmessage = message => {
      if (stopped) return
      try {
        const value = JSON.parse(message.data)
        if (!hasSnapshot) {
          model.snapshot(value)
          hasSnapshot = true
          wait = 500
        } else {
          model.receive(parseEvent(value), performance.now())
        }
        update(model.session ? 'Connected' : 'Waiting for Unity', true)
      } catch {
        update('Resyncing…', false)
        socket.close()
      }
    }
    socket.onclose = () => {
      if (stopped) return
      update('Disconnected · retrying', false)
      timer = setTimeout(connect, wait)
      wait = Math.min(wait * 2, 8000)
    }
    socket.onerror = () => socket.close()
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(timer)
    socket.close()
  }
}

export function playRecording(model: Visualization, events: SessionEvent[], onEnd: () => void) {
  let index = 0
  let playing = false
  let frame = 0
  let start = 0
  const firstTime = events[0].timestampMs
  const duration = events.at(-1)!.timestampMs

  function advance(time: number) {
    const elapsed = Math.min(time, duration)
    while (index < events.length && events[index].timestampMs <= elapsed) model.receive(events[index++])
    model.timelineMs = elapsed
  }

  function tick(now: number) {
    advance(now - start)
    if (index >= events.length) {
      playing = false
      onEnd()
    } else {
      frame = requestAnimationFrame(tick)
    }
  }

  function play() {
    if (playing || index >= events.length) return
    playing = true
    start = performance.now() - model.timelineMs
    frame = requestAnimationFrame(tick)
  }

  function pause() {
    playing = false
    cancelAnimationFrame(frame)
  }

  function restart() {
    pause()
    model.clear()
    index = 0
    advance(firstTime)
  }

  restart()
  return { play, pause, restart, get finished() { return index >= events.length } }
}
