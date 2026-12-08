import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { createRelay } from '../relay.ts'
import { demoEvents } from '../src/demo.ts'

test('relay rejects unauthorized, invalid and oversized work, fans out, and snapshots on reconnect', { timeout: 5000 }, async t => {
  const token = 'relay-test-token'
  const server = createServer((request, response) => handle(request, response, () => response.end()))
  const [, , , stroke] = demoEvents
  const handle = createRelay(server, token, Buffer.byteLength(JSON.stringify(stroke)) + 8)
  const sockets: WebSocket[] = []
  t.after(() => { sockets.forEach(socket => socket.terminate()); server.close() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `127.0.0.1:${address.port}`

  function publish(events: unknown, authorized = true) {
    return fetch(`http://${base}/api/publish`, {
      method: 'POST',
      headers: authorized ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(events),
    })
  }
  async function viewer() {
    const socket = new WebSocket(`ws://${base}/ws`)
    sockets.push(socket)
    const messages: unknown[] = []
    socket.on('message', data => messages.push(JSON.parse(data.toString())))
    await once(socket, 'message')
    return { socket, messages }
  }

  const first = await viewer()
  assert.deepEqual(first.messages, [{ type: 'snapshot', sessionId: null, lastSequence: -1, events: [] }])
  assert.equal((await publish(demoEvents.slice(0, 4), false)).status, 401)
  assert.equal((await publish([{ version: 2 }])).status, 400)
  assert.equal((await publish([stroke])).status, 409)
  const second = await viewer()
  const events = demoEvents.slice(0, 4)
  assert.equal((await publish(events)).status, 200)
  await Promise.all([first, second].map(async peer => {
    while (peer.messages.length < 5) await once(peer.socket, 'message')
    assert.deepEqual(peer.messages.slice(1), events)
  }))
  assert.equal((await (await publish(events)).json()).accepted, 0)
  assert.equal((await publish([demoEvents[5]])).status, 409)
  assert.equal((await publish([{ ...stroke, sequence: 4 }])).status, 507)
  const health = await (await fetch(`http://${base}/api/health`)).json()
  assert.match(health.publishIssue, /Artwork limit reached/)
  second.socket.close()
  const rejoined = await viewer()
  assert.deepEqual(rejoined.messages[0], { type: 'snapshot', sessionId: events[0].sessionId, lastSequence: 3, events })
  const nextSession = { ...events[0], sessionId: 'new-visualization' }
  assert.equal((await publish([nextSession])).status, 200)
  assert.equal((await publish(events)).status, 409)
  const late = await viewer()
  assert.deepEqual(late.messages[0], { type: 'snapshot', sessionId: 'new-visualization', lastSequence: 0, events: [nextSession] })
  late.socket.send(JSON.stringify({ command: 'ignored' }))
  const [code] = await once(late.socket, 'close')
  assert.equal(code, 1008)
})
