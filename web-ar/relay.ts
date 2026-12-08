import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { ART_BYTES_LIMIT, HISTORY_LIMIT, matchesSource, orderedAfter, parseBatch } from './src/contract.ts'
import type { EventOf, SessionEvent, Snapshot } from './src/contract.ts'

const MAX_BODY = 1024 * 1024
const MAX_STROKES = 10_000
const VIEWER_QUEUE_LIMIT = 24 * 1024 * 1024
const PLACEHOLDER = 'replace-with-a-long-random-secret'

function reply(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

export function createRelay(server: Server, token = '', artLimit = ART_BYTES_LIMIT) {
  const publishingEnabled = Boolean(token && token !== PLACEHOLDER)
  const expected = Buffer.from(`Bearer ${token}`)
  const viewers = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const retired = new Set<string>()
  let session: EventOf<'session'> | undefined
  let last: SessionEvent | undefined
  let art: EventOf<'stroke'>[] = []
  let targets: EventOf<'robot_target'>[] = []
  let feedback: EventOf<'robot_feedback'>[] = []
  let ai: EventOf<'ai_state'> | undefined
  let status: EventOf<'robot_status'> | undefined
  let artBytes = 0
  let publishIssue: string | null = null

  function snapshot(): Snapshot {
    if (!session || !last) return { type: 'snapshot', sessionId: null, lastSequence: -1, events: [] }
    const events: SessionEvent[] = [session, ...art, ...targets, ...feedback]
    if (ai) events.push(ai)
    if (status) events.push(status)
    events.sort((a, b) => a.sequence - b.sequence)
    return { type: 'snapshot', sessionId: session.sessionId, lastSequence: last.sequence, events }
  }

  const alive = new WeakSet<WebSocket>()
  viewers.on('connection', socket => {
    alive.add(socket)
    socket.on('pong', () => alive.add(socket))
    socket.on('error', () => socket.terminate())
    socket.on('message', () => socket.close(1008, 'Read-only connection'))
    socket.send(JSON.stringify(snapshot()))
  })
  server.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?')[0] !== '/ws') return
    if (viewers.clients.size >= 128) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      return
    }
    viewers.handleUpgrade(request, socket, head, client => viewers.emit('connection', client, request))
  })
  const heartbeat = setInterval(() => {
    for (const socket of viewers.clients) {
      if (!alive.delete(socket)) socket.terminate()
      else socket.ping()
    }
  }, 15_000)
  heartbeat.unref()
  server.on('close', () => {
    clearInterval(heartbeat)
    for (const socket of viewers.clients) socket.terminate()
    viewers.close()
  })

  function accept(events: SessionEvent[], response: ServerResponse) {
    const first = events[0]
    const startsSession = first.sessionId !== session?.sessionId
    const incoming = startsSession ? first : session
    if (!incoming || incoming.type !== 'session' || (startsSession && retired.has(incoming.sessionId))) {
      publishIssue = 'Unknown session. Replay from sequence 0 or start a new session.'
      reply(response, 409, { error: publishIssue, sessionId: session?.sessionId ?? null, lastSequence: last?.sequence ?? -1 })
      return
    }
    for (let i = 0; i < events.length; i++) {
      const event = events[i]
      if (event.sessionId !== incoming.sessionId || !matchesSource(incoming, event) ||
          (i > 0 && !orderedAfter(events[i - 1], event, true))) {
        reply(response, 422, { error: 'Publish one session at a time, in sequence.' })
        return
      }
    }

    // Sequence numbers identify immutable events. Retries can overlap an accepted prefix.
    const previous = startsSession ? undefined : last
    const fresh = events.filter(event => event.sequence > (previous?.sequence ?? -1))
    if (previous && fresh.length && !orderedAfter(previous, fresh[0], true)) {
      publishIssue = 'Sequence or timestamp conflict. Retry from the next sequence.'
      reply(response, 409, { error: publishIssue, sessionId: incoming.sessionId, lastSequence: previous.sequence })
      return
    }

    const encoded = fresh.map(event => JSON.stringify(event))
    let bytes = startsSession ? 0 : artBytes
    let count = startsSession ? 0 : art.length
    fresh.forEach((event, index) => {
      if (event.type === 'stroke') {
        bytes += Buffer.byteLength(encoded[index])
        count++
      }
    })
    if (bytes > artLimit || count > MAX_STROKES) {
      publishIssue = 'Artwork limit reached. Existing artwork was kept. Start a new session to continue.'
      reply(response, 507, { error: publishIssue, sessionId: session?.sessionId ?? null, lastSequence: last?.sequence ?? -1 })
      return
    }

    if (startsSession) {
      if (session) {
        retired.add(session.sessionId)
        if (retired.size > 256) retired.delete(retired.values().next().value!)
      }
      session = incoming
      art = []
      targets = []
      feedback = []
      ai = status = undefined
    }
    artBytes = bytes
    if (fresh.length) publishIssue = null
    fresh.forEach((event, index) => {
      last = event
      switch (event.type) {
        case 'stroke': art.push(event); break
        case 'ai_state': ai = event; break
        case 'robot_status': status = event; break
        case 'robot_target':
          targets.push(event)
          if (targets.length > HISTORY_LIMIT) targets.shift()
          break
        case 'robot_feedback':
          feedback.push(event)
          if (feedback.length > HISTORY_LIMIT) feedback.shift()
          break
      }
      for (const socket of viewers.clients) {
        if (socket.readyState !== WebSocket.OPEN) continue
        if (socket.bufferedAmount > VIEWER_QUEUE_LIMIT) socket.terminate()
        else socket.send(encoded[index])
      }
    })
    reply(response, 200, { sessionId: session?.sessionId, lastSequence: last?.sequence, accepted: fresh.length })
  }

  return function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    const path = request.url?.split('?')[0]
    if (path === '/api/health' && request.method === 'GET') {
      reply(response, 200, { ok: true, publishingEnabled, sessionId: session?.sessionId ?? null,
        lastSequence: last?.sequence ?? -1, artBytes, artLimit, publishIssue })
      return
    }
    if (path !== '/api/publish' && path !== '/api/health' && path !== '/ws') {
      next()
      return
    }
    if (path !== '/api/publish' || request.method !== 'POST') {
      reply(response, 405, { error: 'Method not allowed.' })
      return
    }
    if (!publishingEnabled) {
      reply(response, 503, { error: 'Publishing is disabled. Configure PUBLISH_TOKEN on the relay.' })
      return
    }
    const provided = Buffer.from(request.headers.authorization ?? '')
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      reply(response, 401, { error: 'Valid publisher token required.' })
      return
    }
    let length = 0
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length > MAX_BODY) {
        if (!response.writableEnded) reply(response, 413, { error: 'Publish batch exceeds 1 MiB.' })
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (response.writableEnded) return
      let events: SessionEvent[]
      try {
        events = parseBatch(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        reply(response, 400, { error: error instanceof Error ? error.message : 'Invalid publish batch.' })
        return
      }
      accept(events, response)
    })
    request.on('error', () => {
      if (!response.writableEnded) reply(response, 400, { error: 'Publish request interrupted.' })
    })
  }
}
