import * as THREE from 'three'
import { abbPoint } from './coordinates.ts'
import type { Point } from './contract.ts'

export const rulerLength = 0.1

export function createCalibration() {
  const marker = new THREE.Group()
  const base = new THREE.Group()
  const origin = new THREE.Vector3()

  function label(group: THREE.Group, text: string, at: THREE.Vector3, color = '#ffffff') {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    ctx.font = 'bold 28px sans-serif'
    canvas.width = Math.ceil(ctx.measureText(text).width) + 20
    canvas.height = 42
    ctx.fillStyle = '#171817'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.font = 'bold 28px sans-serif'
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 10, 22)
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas), depthTest: false, depthWrite: false,
    }))
    sprite.scale.set(0.024 * canvas.width / canvas.height, 0.024, 1)
    sprite.position.copy(at)
    sprite.renderOrder = 1
    group.add(sprite)
  }

  function lines(group: THREE.Group, color: string, ...points: THREE.Vector3[]) {
    group.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color }),
    ))
  }

  const tick = (x: number, z: number) => new THREE.Vector3(x, 0, z)
  lines(marker, '#d67b00',
    origin, tick(rulerLength, 0),
    tick(0, -0.012), tick(0, 0.012),
    tick(rulerLength, -0.012), tick(rulerLength, 0.012),
  )
  label(marker, 'Hiro origin', new THREE.Vector3(0, 0, 0.035))
  label(marker, '100 mm', new THREE.Vector3(rulerLength / 2, 0, -0.03), '#fff4a3')

  const axes: { name: string; color: string; direction: Point }[] = [
    { name: 'X', color: '#ff8277', direction: [1, 0, 0] },
    { name: 'Y', color: '#9be888', direction: [0, 1, 0] },
    { name: 'Z', color: '#8fbdff', direction: [0, 0, 1] },
  ]
  for (const { name, color, direction } of axes) {
    const axis = abbPoint(direction)
    lines(base, color, origin, axis.clone().multiplyScalar(0.075))
    label(base, name, axis.multiplyScalar(0.09), color)
  }
  label(base, 'ABB base', new THREE.Vector3(0, 0, 0.035))

  function dispose() {
    for (const group of [marker, base]) {
      for (const object of group.children) {
        if (object instanceof THREE.Sprite) {
          object.material.map?.dispose()
          object.material.dispose()
        } else if (object instanceof THREE.LineSegments) {
          object.geometry.dispose()
          object.material.dispose()
        }
      }
    }
  }

  return { marker, base, dispose }
}
