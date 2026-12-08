import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { abbPoint, abbRotation } from './coordinates.ts'
import type { EventOf } from './contract.ts'
import type { Visualization } from './data.ts'

const SIDES = 8
const CHUNK_SIZE = 32

function strokeGeometry(stroke: EventOf<'stroke'>['data']) {
  const points = stroke.points.map(abbPoint).filter((point, index, all) =>
    index === 0 || !point.equals(all[index - 1]))
  if (points.length < 2 || (!stroke.startWidth && !stroke.endWidth)) return

  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const distances = [0]
  for (let i = 1; i < points.length; i++) distances.push(distances[i - 1] + points[i].distanceTo(points[i - 1]))

  const normal = new THREE.Vector3()
  const previousTangent = new THREE.Vector3()
  const tangent = new THREE.Vector3()
  const binormal = new THREE.Vector3()
  const transport = new THREE.Quaternion()
  const axis = new THREE.Vector3()
  const ringPoint = new THREE.Vector3()
  const end = points.length - 1

  for (let i = 0; i <= end; i++) {
    tangent.subVectors(points[Math.min(i + 1, end)], points[Math.max(i - 1, 0)])
    if (!tangent.lengthSq()) tangent.subVectors(points[i], points[i - 1])
    tangent.normalize()
    // Parallel transport keeps tube rings from flipping when a stroke turns.
    if (i === 0) normal.crossVectors(tangent, Math.abs(tangent.y) < 0.9 ? axis.set(0, 1, 0) : axis.set(1, 0, 0)).normalize()
    else normal.applyQuaternion(transport.setFromUnitVectors(previousTangent, tangent))
    previousTangent.copy(tangent)
    binormal.crossVectors(tangent, normal)
    const t = distances[i] / distances[end]
    const radius = THREE.MathUtils.lerp(stroke.startWidth, stroke.endWidth, t) / 2
    const color = stroke.startColor.map((channel, index) => THREE.MathUtils.lerp(channel, stroke.endColor[index], t))
    for (let side = 0; side < SIDES; side++) {
      const angle = 2 * Math.PI * side / SIDES
      ringPoint.copy(points[i]).addScaledVector(normal, radius * Math.cos(angle))
        .addScaledVector(binormal, radius * Math.sin(angle))
      positions.push(ringPoint.x, ringPoint.y, ringPoint.z)
      colors.push(...color)
      if (i > 0) {
        const a = (i - 1) * SIDES + side
        const b = (i - 1) * SIDES + (side + 1) % SIDES
        indices.push(a, b, a + SIDES, b, b + SIDES, a + SIDES)
      }
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
    .setIndex(indices)
}

export const defaultLayers = { validated: true, transmitted: true, feedback: true, workspace: true }
export type Layers = typeof defaultLayers

export function createArtwork() {
  const root = new THREE.Group()
  const strokes = new THREE.Group()
  const validated = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#f3cf70' }))
  const transmitted = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#87caff' }))
  const workspace = new THREE.Box3Helper(new THREE.Box3(), '#73756b')
  const tcp = new THREE.Group()
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.005, 12, 8), new THREE.MeshBasicMaterial({ color: '#77e9a8' }))
  const axes = new THREE.AxesHelper(0.025)
  tcp.add(dot, axes)
  root.add(strokes, workspace, validated, transmitted, tcp)

  const opaque = new THREE.MeshBasicMaterial({ vertexColors: true })
  const translucent = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false })
  const makeChunk = (material: THREE.MeshBasicMaterial) => ({
    material, parts: [] as THREE.BufferGeometry[], mesh: undefined as THREE.Mesh | undefined, dirty: false,
  })
  const solid = makeChunk(opaque)
  const transparent = makeChunk(translucent)
  const bounds = new THREE.Box3()
  let previousModel: Visualization | undefined
  let revision = -1
  let cursor = 0
  let previousTarget: EventOf<'robot_target'> | undefined

  function flush(chunk: ReturnType<typeof makeChunk>) {
    if (!chunk.dirty) return
    const geometry = mergeGeometries(chunk.parts)
    if (chunk.mesh) {
      chunk.mesh.geometry.dispose()
      chunk.mesh.geometry = geometry
    } else {
      chunk.mesh = new THREE.Mesh(geometry, chunk.material)
      strokes.add(chunk.mesh)
    }
    chunk.dirty = false
    if (chunk.parts.length >= CHUNK_SIZE) {
      chunk.parts.forEach(part => part.dispose())
      chunk.parts.length = 0
      chunk.mesh = undefined
    }
  }

  function setLine(line: typeof validated, points: THREE.Vector3[]) {
    line.geometry.dispose()
    line.geometry = new THREE.BufferGeometry().setFromPoints(points)
  }

  function clear() {
    for (const mesh of strokes.children as THREE.Mesh[]) mesh.geometry.dispose()
    strokes.clear()
    for (const chunk of [solid, transparent]) {
      chunk.parts.forEach(part => part.dispose())
      chunk.parts.length = 0
      chunk.mesh = undefined
      chunk.dirty = false
    }
    cursor = 0
    previousTarget = undefined
    bounds.makeEmpty()
    setLine(validated, [])
    setLine(transmitted, [])
  }

  function sync(model: Visualization, show: Layers, sample: EventOf<'robot_feedback'> | null) {
    const reset = previousModel !== model || revision !== model.revision
    if (reset) {
      clear()
      previousModel = model
      revision = model.revision
      const box = model.session?.data.workspace
      workspace.box.makeEmpty()
      if (box) workspace.box.setFromPoints([abbPoint(box.min), abbPoint(box.max)])
    }

    while (cursor < model.strokes.length) {
      const { data } = model.strokes[cursor++]
      const geometry = strokeGeometry(data)
      if (!geometry) continue
      geometry.computeBoundingBox()
      bounds.union(geometry.boundingBox!)
      const chunk = data.startColor[3] === 1 && data.endColor[3] === 1 ? solid : transparent
      chunk.parts.push(geometry)
      chunk.dirty = true
      if (chunk.parts.length === CHUNK_SIZE) flush(chunk)
    }
    flush(solid)
    flush(transparent)

    const lastTarget = model.targets.at(-1)
    if (previousTarget !== lastTarget) {
      previousTarget = lastTarget
      setLine(validated, model.targets.filter(event => event.data.stage === 'validated').map(event => abbPoint(event.data.position)))
      setLine(transmitted, model.targets.filter(event => event.data.stage === 'transmitted').map(event => abbPoint(event.data.position)))
    }
    validated.visible = show.validated
    transmitted.visible = show.transmitted
    workspace.visible = show.workspace && !workspace.box.isEmpty()
    tcp.visible = show.feedback && Boolean(sample)
    if (sample?.data.position && show.feedback) {
      tcp.position.copy(abbPoint(sample.data.position))
      const rotation = sample.data.rotation
      axes.visible = rotation !== null
      if (rotation) tcp.quaternion.copy(abbRotation(rotation))
    }
    return reset
  }

  function getBounds() {
    return bounds.isEmpty() ? workspace.box : bounds
  }

  function dispose() {
    clear()
    for (const object of [validated, transmitted, workspace, dot, axes]) {
      object.geometry.dispose()
      for (const material of [object.material].flat()) material.dispose()
    }
    opaque.dispose()
    translucent.dispose()
  }

  return { root, sync, getBounds, dispose }
}
