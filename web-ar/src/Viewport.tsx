import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createArtwork } from './artwork.ts'
import type { Layers } from './artwork.ts'
import { createCalibration } from './calibration.ts'
import { baseToMarker } from './coordinates.ts'
import type { Visualization } from './data.ts'
import { Button } from './components/ui/button.tsx'
import { startTracking } from './tracking.ts'

const hiddenLayers = { validated: false, transmitted: false, feedback: false, workspace: false }
type Props = {
  mode: 'ar' | '3d' | 'preview'
  model: Visualization
  layers?: Layers
  showCalibration?: boolean
  live?: boolean
  connected?: boolean
  open3D?: () => void
}

export function Viewport(props: Props) {
  const { mode, open3D } = props
  const host = useRef<HTMLDivElement>(null)
  const current = useRef(props)
  current.current = props
  const reset = useRef<() => void>(() => {})
  const [hint, setHint] = useState({ text: '', failed: false })

  useEffect(() => {
    const element = host.current!
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      if (mode !== 'preview') setHint({ text: 'This device could not start WebGL.', failed: true })
      return
    }
    setHint({ text: '', failed: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.domElement.className = mode === 'ar'
      ? 'absolute top-1/2 left-1/2 block -translate-x-1/2 -translate-y-1/2 touch-none'
      : 'absolute inset-0 block size-full touch-none'
    renderer.domElement.setAttribute('aria-label', 'Three-dimensional Wanderer artwork')
    element.append(renderer.domElement)
    const scene = new THREE.Scene()
    const artwork = createArtwork()
    const camera = new THREE.PerspectiveCamera(39, 1, 0.01, 200)
    const fitTarget = new THREE.Vector3()
    const fitSize = new THREE.Vector3()
    let calibration: ReturnType<typeof createCalibration> | undefined
    let tracking: ReturnType<typeof startTracking> | undefined
    let orbit: OrbitControls | undefined
    let needsFit = true
    let trackingFailed = false

    if (mode === 'ar') {
      const anchor = new THREE.Group()
      const base = new THREE.Group()
      base.applyMatrix4(baseToMarker())
      calibration = createCalibration()
      calibration.marker.visible = calibration.base.visible = false
      base.add(artwork.root, calibration.base)
      anchor.add(base, calibration.marker)
      scene.add(anchor)
      tracking = startTracking(element, renderer, camera, anchor, (text, failed = false) => {
        trackingFailed = failed
        setHint({ text, failed })
      })
    } else {
      scene.add(artwork.root)
      orbit = new OrbitControls(camera, renderer.domElement)
      orbit.enableDamping = mode === '3d'
      orbit.enabled = mode === '3d'
      orbit.minDistance = 0.005
      orbit.maxDistance = 50
      orbit.target.set(0, 0.18, 0.5)
      camera.position.set(0.45, 0.55, 1.15)
      orbit.update()
    }

    function fit() {
      if (!orbit) return
      const bounds = artwork.getBounds()
      if (bounds.isEmpty()) return
      bounds.getCenter(fitTarget)
      bounds.getSize(fitSize)
      const diameter = Math.max(fitSize.length(), 0.04)
      const halfFov = THREE.MathUtils.degToRad(camera.fov) / 2
      const limitingFov = Math.min(halfFov, Math.atan(Math.tan(halfFov) * camera.aspect))
      const distance = diameter * (mode === 'preview' ? 0.43 : 0.53) / Math.tan(limitingFov)
      orbit.target.copy(fitTarget)
      camera.position.copy(fitTarget).addScaledVector(new THREE.Vector3(0.45, 0.65, 1).normalize(), distance)
      orbit.maxDistance = Math.max(50, distance * 4)
      orbit.update()
      needsFit = false
    }

    function resize() {
      if (!element.clientWidth || !element.clientHeight) return
      if (tracking) {
        tracking.resize()
      } else {
        renderer.setSize(element.clientWidth, element.clientHeight, false)
        camera.aspect = element.clientWidth / element.clientHeight
        camera.updateProjectionMatrix()
        if (mode === 'preview') fit()
      }
    }

    reset.current = fit
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    renderer.setAnimationLoop(now => {
      if (trackingFailed) return
      const { model, layers, showCalibration, live = false, connected = false } = current.current
      if (calibration) calibration.marker.visible = calibration.base.visible = showCalibration ?? false
      const sample = layers?.feedback ? model.feedbackState(live, connected, now).sample : null
      if (artwork.sync(model, layers ?? hiddenLayers, sample)) needsFit = true
      if (needsFit && orbit) fit()
      orbit?.update()
      tracking?.update()
      renderer.render(scene, camera)
    })
    return () => {
      renderer.setAnimationLoop(null)
      reset.current = () => {}
      observer.disconnect()
      tracking?.stop()
      orbit?.dispose()
      artwork.dispose()
      calibration?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    }
  }, [mode])

  const viewportSize = mode === 'preview'
    ? 'h-[clamp(220px,68vw,400px)] tablet:h-[min(53vw,590px)] tablet:min-h-[360px]'
    : 'h-[clamp(310px,64svh,780px)] bg-stage'
  const overlay = 'absolute inset-x-3 bottom-3 flex items-center gap-2.5 rounded-xs bg-background/95 px-3 py-1.5 text-[0.8125rem]'

  return <div className={`relative overflow-hidden ${viewportSize}`}>
    <div className="absolute inset-0" ref={host} aria-hidden={mode === 'preview' ? true : undefined} />
    {hint.text && <div className={`${overlay} flex-wrap`} role="status">
      {hint.text}
      {hint.failed && mode === 'ar' && <Button variant="outline" onClick={open3D}>Explore in 3D</Button>}
    </div>}
    {mode === '3d' && <div className={`${overlay} justify-between`}>
      <span className="text-muted-foreground">Drag to orbit · Pinch or scroll to zoom</span>
      <Button variant="ghost" size="compact" onClick={() => reset.current()}>Reset view</Button>
    </div>}
  </div>
}
