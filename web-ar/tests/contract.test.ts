import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { rulerLength } from '../src/calibration.ts'
import { parseEvent, parseRecording, parseSnapshot } from '../src/contract.ts'
import { abbPoint, abbRotation, markerAlignment, baseToMarker } from '../src/coordinates.ts'
import { demoEvents } from '../src/demo.ts'
import { Visualization } from '../src/data.ts'

test('version 1 events validate explicit nulls, finite tuples, and complete recordings', () => {
  assert.deepEqual(parseRecording(demoEvents), demoEvents)
  assert.throws(() => parseEvent({ ...demoEvents[0], version: 2 }), /Invalid/)
  assert.throws(() => parseEvent({ ...demoEvents[0], sequence: 1 }), /Invalid/)
  assert.throws(() => parseEvent({ ...demoEvents[3], data: { ...demoEvents[3].data, startColor: [1, 2, 0, 1] } }), /Invalid/)
  assert.throws(() => parseEvent({ ...demoEvents[3], data: { ...demoEvents[3].data, points: [[0, 0, Infinity], [0, 0, 0]] } }), /Invalid/)
  const missing = { version: 1, sessionId: 'check', sequence: 1, timestampMs: 10, type: 'robot_feedback',
    data: { position: null, rotation: null, source: 'physical', ageMs: null, valid: false } }
  assert.deepEqual(parseEvent(missing), missing)
  assert.throws(() => parseEvent({ ...missing, data: { ...missing.data, ageMs: undefined } }), /Invalid/)
  assert.throws(() => parseRecording([demoEvents[0], demoEvents[3]]), /contiguous/)
})

test('snapshot gaps are permitted and a new session replaces all prior artwork', () => {
  const model = new Visualization()
  const [session, , , stroke] = demoEvents
  const snapshot = { type: 'snapshot', sessionId: session.sessionId, lastSequence: stroke.sequence, events: [session, stroke] }
  assert.deepEqual(parseSnapshot(snapshot), snapshot)
  model.snapshot(snapshot)
  assert.equal(model.strokes.length, 1)
  model.receive(stroke)
  assert.equal(model.strokes.length, 1)
  assert.throws(() => model.receive(demoEvents[6]), /sequence gap/)
  model.receive({ ...session, sessionId: 'new' })
  assert.equal(model.strokes.length, 0)
  assert.equal(model.last?.sequence, 0)
  model.snapshot({ type: 'snapshot', sessionId: null, lastSequence: -1, events: [] })
  assert.equal(model.session, undefined)
})

test('mock alignment preserves ABB directions and meters at the 400 mm marker offset', () => {
  const close = (a: Vector3, b: Vector3) => assert.ok(a.distanceTo(b) < 1e-10)
  close(abbPoint([0.12, 0.25, 0.4]), new Vector3(0.12, 0.4, -0.25))
  close(abbPoint([1, 0, 0]).cross(abbPoint([0, 1, 0])), abbPoint([0, 0, 1]))
  assert.equal(markerAlignment.sizeMeters, 0.12)
  assert.equal(markerAlignment.installationAligned, false)
  const origin = abbPoint([0, 0, 0]).applyMatrix4(baseToMarker())
  close(origin, new Vector3(0.40, 0, 0))
  close(abbPoint([0, 0.1, 0.2]).applyMatrix4(baseToMarker()), new Vector3(0.40, 0.2, -0.1))
  assert.equal(rulerLength, 0.1)
  const step = abbPoint([rulerLength, 0, 0]).applyMatrix4(baseToMarker())
  assert.ok(Math.abs(step.distanceTo(origin) - rulerLength) < 1e-10)
  close(abbPoint([1, 0, 0]).applyQuaternion(abbRotation([0, 0, Math.SQRT1_2, Math.SQRT1_2])), abbPoint([0, 1, 0]))
})

test('only fresh feedback with a recent transmitted target yields a tracking error', () => {
  const model = new Visualization()
  const session = parseEvent({ ...demoEvents[0], data: { source: 'robotstudio', frame: 'abb-base', units: 'meters', workspace: null } })
  const target = parseEvent({ ...session, type: 'robot_target', sequence: 1, timestampMs: 50,
    data: { position: [0, 0, 0], rotation: [0, 0, 0, 1], stage: 'transmitted' } })
  const feedback = parseEvent({ ...session, type: 'robot_feedback', sequence: 2, timestampMs: 75,
    data: { position: [0.003, 0.004, 0], rotation: null, valid: true, ageMs: 10, source: 'robotstudio' } })
  model.snapshot({ type: 'snapshot', sessionId: session.sessionId, lastSequence: 2, events: [session, target, feedback] })
  assert.equal(model.feedbackState(true, true, 75).sample, null)
  model.receive({ ...feedback, sequence: 3 }, 75)
  assert.equal(model.feedbackState(true, true, 75).errorMm, 5)
  assert.equal(model.feedbackState(true, false, 75).sample, null)
  assert.equal(model.feedbackState(true, true, 600).sample, null)
  model.receive({ ...feedback, sequence: 4, timestampMs: 300 }, 300)
  assert.equal(model.feedbackState(true, true, 300).errorMm, null)
})
