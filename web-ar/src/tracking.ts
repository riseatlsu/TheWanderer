import type { Camera, Group, WebGLRenderer } from 'three'
import { markerAlignment } from './coordinates.ts'

export function startTracking(
  host: HTMLElement, renderer: WebGLRenderer, camera: Camera, marker: Group,
  report: (status: string, failed?: boolean) => void,
) {
  const video = document.createElement('video')
  video.className = 'absolute inset-0 block size-full object-cover'
  video.autoplay = video.muted = video.playsInline = true
  video.setAttribute('aria-hidden', 'true')
  host.prepend(video)

  let stopped = false
  let stream: MediaStream | undefined
  let releaseTracker: (() => void) | undefined
  let detect: (() => void) | undefined
  let timeout: ReturnType<typeof setTimeout>
  let previousFrame = -1
  let tracked = false
  marker.visible = false

  function resize() {
    if (!video.videoWidth || !host.clientHeight) return
    // Crop both layers identically so the calibrated camera projection still matches the video.
    const cover = Math.max(host.clientWidth / video.videoWidth, host.clientHeight / video.videoHeight)
    renderer.setSize(Math.ceil(video.videoWidth * cover), Math.ceil(video.videoHeight * cover))
  }

  function stop() {
    stopped = true
    clearTimeout(timeout)
    detect = undefined
    marker.visible = false
    releaseTracker?.()
    releaseTracker = undefined
    stream?.getTracks().forEach(track => track.stop())
    video.pause()
    video.srcObject = null
    video.remove()
  }

  function fail(message: string) {
    stop()
    report(message, true)
  }

  async function initialize() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail('Open the HTTPS link in Safari or Chrome.')
      return
    }
    report('Allow camera access.')
    try {
      const cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      if (stopped) {
        cameraStream.getTracks().forEach(track => track.stop())
        return
      }
      stream = cameraStream
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (!stopped) fail('The camera stopped. Reopen AR or explore in 3D.')
      }, { once: true }))
      timeout = setTimeout(() => fail('Marker tracking could not start. Try reopening AR.'), 15_000)
      video.srcObject = stream
      await video.play()
      if (stopped) return
      resize()
      report('Starting marker tracking…')
      const { THREEx } = await import('@ar-js-org/ar.js-threejs')
      if (stopped) return
      const detectionScale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
      const context = new THREEx.ArToolkitContext({
        cameraParametersUrl: '/camera_para.dat', detectionMode: 'mono',
        canvasWidth: Math.round(video.videoWidth * detectionScale), canvasHeight: Math.round(video.videoHeight * detectionScale),
        maxDetectionRate: 30,
      })
      context.init(() => {
        const controller = context.arController
        if (stopped) {
          controller.dispose()
          return
        }
        const controls = new THREEx.ArMarkerControls(context, marker, {
          type: 'pattern', patternUrl: '/patt.hiro', size: 1,
          changeMatrixMode: 'modelViewMatrix',
        })
        releaseTracker = () => {
          controls.dispose()
          controller.dispose()
        }
        camera.projectionMatrix.copy(context.getProjectionMatrix())
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        clearTimeout(timeout)
        report('Find the Hiro marker.')
        detect = () => {
          if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            marker.visible = false
            if (tracked) report('Keep Hiro in view.')
            tracked = false
            return
          }
          if (video.currentTime === previousFrame) return
          previousFrame = video.currentTime
          if (!context.update(video)) return
          if (marker.visible) {
            // This AR.js build gives stale poses at size 0.12. Solve at unit width and convert the pose to meters.
            marker.position.multiplyScalar(markerAlignment.sizeMeters)
            marker.matrix.setPosition(marker.position)
            marker.matrixWorldNeedsUpdate = true
          }
          if (marker.visible === tracked) return
          tracked = marker.visible
          report(tracked ? 'Marker tracked' : 'Marker lost. Bring Hiro back into view.')
        }
      })
    } catch (error) {
      if (stopped) return
      const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      fail(denied ? 'Camera access was denied. Check browser permissions.'
        : 'The camera could not start. Check that it is available or explore in 3D.')
    }
  }

  void initialize()
  return {
    resize,
    update() {
      try {
        detect?.()
      } catch {
        fail('Marker tracking stopped. Reopen AR or explore in 3D.')
      }
    },
    stop,
  }
}
