import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Point, Quad } from './contract.ts'

// AR.js uses meters in the XZ marker plane, with +Y out of the marker face.
export const markerAlignment = {
  sizeMeters: 0.12,
  installationAligned: false,
  baseOriginInMarkerMeters: [0.40, 0, 0] as Point,
  baseRotationInMarkerDegrees: [0, 0, 0] as Point,
}

const abbToThree = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)
const threeToAbb = abbToThree.clone().invert()

export function abbPoint(point: Point) {
  return new Vector3(point[0], point[2], -point[1])
}

export function abbRotation(rotation: Quad) {
  // Re-express both the world and tool axes in the rendering basis.
  return abbToThree.clone().multiply(new Quaternion(...rotation).normalize()).multiply(threeToAbb)
}

export function baseToMarker() {
  const [x, y, z] = markerAlignment.baseRotationInMarkerDegrees
  const radians = Math.PI / 180
  return new Matrix4().compose(
    new Vector3(...markerAlignment.baseOriginInMarkerMeters),
    new Quaternion().setFromEuler(new Euler(x * radians, y * radians, z * radians)),
    new Vector3(1, 1, 1),
  )
}
