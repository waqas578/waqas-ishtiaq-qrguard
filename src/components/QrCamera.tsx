import { useEffect, useRef, useState } from 'react'
import {
  cameraErrorMessage,
  checkCameraSupport,
  grabVideoFrame,
  startCameraStream,
  stopCameraStream,
  waitForVideoDimensions,
} from '../lib/camera'
import { decodeQrFromImageData } from '../lib/decodeQr'
import { DecodedResultPanel } from './DecodedResultPanel'

type CameraStatus = 'idle' | 'starting' | 'scanning' | 'success' | 'error'

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export function QrCamera() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)
  const rvfcRef = useRef<number | null>(null)
  const scanningRef = useRef(false)
  const busyRef = useRef(false)

  const [status, setStatus] = useState<CameraStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [payload, setPayload] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const support = checkCameraSupport()

  useEffect(() => {
    return () => {
      stopScanLoop()
      stopCameraStream(streamRef.current)
      streamRef.current = null
    }
  }, [])

  function ensureCanvas(): HTMLCanvasElement {
    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas')
    }
    return canvasRef.current
  }

  function stopScanLoop() {
    scanningRef.current = false
    busyRef.current = false

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    const video = videoRef.current as VideoWithFrameCallback | null
    if (video && rvfcRef.current !== null && video.cancelVideoFrameCallback) {
      video.cancelVideoFrameCallback(rvfcRef.current)
      rvfcRef.current = null
    }
  }

  function scheduleNextFrame() {
    if (!scanningRef.current) return

    const video = videoRef.current as VideoWithFrameCallback | null
    if (video?.requestVideoFrameCallback) {
      rvfcRef.current = video.requestVideoFrameCallback(() => {
        void runScanTick()
      })
      return
    }

    rafRef.current = requestAnimationFrame(() => {
      void runScanTick()
    })
  }

  async function runScanTick() {
    if (!scanningRef.current) return
    // A decode is already in flight; that call schedules the next frame.
    if (busyRef.current) return

    const video = videoRef.current
    if (
      !video ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0
    ) {
      scheduleNextFrame()
      return
    }

    busyRef.current = true
    try {
      const imageData = await grabVideoFrame(video, ensureCanvas())
      if (!scanningRef.current || !imageData) {
        return
      }

      const decoded = decodeQrFromImageData(imageData)
      if (decoded.ok) {
        scanningRef.current = false
        setPayload(decoded.data)
        setStatus('success')
        setCopied(false)
        stopCameraStream(streamRef.current)
        streamRef.current = null
        if (videoRef.current) {
          videoRef.current.srcObject = null
        }
        return
      }
    } finally {
      busyRef.current = false
      if (scanningRef.current) {
        scheduleNextFrame()
      }
    }
  }

  async function startCamera() {
    setError(null)
    setPayload(null)
    setCopied(false)
    setStatus('starting')

    stopScanLoop()
    stopCameraStream(streamRef.current)
    streamRef.current = null

    try {
      const stream = await startCameraStream()
      streamRef.current = stream

      const video = videoRef.current
      if (!video) {
        stopCameraStream(stream)
        streamRef.current = null
        setError('Could not attach the camera preview.')
        setStatus('error')
        return
      }

      // React's muted attribute is not always enough for autoplay policies.
      video.muted = true
      video.playsInline = true
      video.setAttribute('playsinline', 'true')
      video.srcObject = stream

      await video.play()

      const ready = await waitForVideoDimensions(video)
      if (!ready) {
        stopCameraStream(stream)
        streamRef.current = null
        video.srcObject = null
        setError(
          'Camera started but no video frames arrived. Try another browser or check that the webcam is not blocked.',
        )
        setStatus('error')
        return
      }

      scanningRef.current = true
      setStatus('scanning')
      scheduleNextFrame()
    } catch (err) {
      stopCameraStream(streamRef.current)
      streamRef.current = null
      setError(cameraErrorMessage(err))
      setStatus('error')
    }
  }

  function stopCamera() {
    stopScanLoop()
    stopCameraStream(streamRef.current)
    streamRef.current = null
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setStatus(payload ? 'success' : 'idle')
  }

  async function copyDestination() {
    if (!payload) return
    try {
      await navigator.clipboard.writeText(payload)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const showPreview = status === 'starting' || status === 'scanning'

  return (
    <section className="camera-panel" aria-labelledby="camera-heading">
      <h2 id="camera-heading">Scan with camera</h2>
      <p className="upload-lead">
        Point the camera at a QR code. QRGuard decodes it locally, shows the
        destination and risk rank, and does not open the link for you.
        Camera access needs HTTPS or localhost; a phone on plain HTTP often
        cannot use the camera.
      </p>

      {!support.ok && (
        <div className="result result--error" role="alert">
          <div className="result__header">
            <h3>Camera unavailable</h3>
            <span className="result__badge result__badge--error">Blocked</span>
          </div>
          <p>{support.message}</p>
        </div>
      )}

      {support.ok && (
        <div className="camera-controls">
          {(status === 'idle' || status === 'error' || status === 'success') && (
            <button type="button" className="btn btn--primary" onClick={() => void startCamera()}>
              {status === 'success' ? 'Scan again' : 'Start camera'}
            </button>
          )}
          {(status === 'starting' || status === 'scanning') && (
            <button type="button" className="btn" onClick={stopCamera}>
              Stop camera
            </button>
          )}
        </div>
      )}

      {/*
        Keep the stage in the layout while starting/scanning (avoid display:none
        on the video, which can stall frame delivery in some browsers).
      */}
      <div className={showPreview ? 'camera-stage' : 'camera-stage camera-stage--idle'}>
        <video
          ref={videoRef}
          className="camera-video"
          playsInline
          muted
          autoPlay
          aria-label="Live camera preview for QR scanning"
        />
        {status === 'scanning' && (
          <p className="camera-hint" role="status">
            Looking for a QR code…
          </p>
        )}
        {status === 'starting' && (
          <p className="camera-hint" role="status">
            Starting camera…
          </p>
        )}
      </div>

      <div className="status-region" aria-live="polite" aria-atomic="true">
        {status === 'error' && error && (
          <div className="result result--error" role="alert">
            <div className="result__header">
              <h3>Could not use camera</h3>
              <span className="result__badge result__badge--error">Error</span>
            </div>
            <p>{error}</p>
          </div>
        )}

        {payload && (
          <DecodedResultPanel
            key={payload}
            payload={payload}
            copied={copied}
            onCopy={() => void copyDestination()}
          />
        )}
      </div>
    </section>
  )
}
