import jsQR from 'jsqr'
import { Camera as CameraIcon, CameraOff, Upload } from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'

import { fileToImage } from '../lib/face'
import { Button } from './ui'

export interface CameraHandle {
  /** Current frame as a canvas (or the uploaded image), for face processing. */
  frame: () => HTMLCanvasElement | HTMLImageElement | null
}

/**
 * Webcam view with an image-upload fallback (for laptops without a camera or
 * when testing). Optionally scans QR codes continuously.
 */
export const Camera = forwardRef<CameraHandle, { onQr?: (text: string) => void; height?: number }>(function Camera({ onQr, height = 260 }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState<string | null>(null)

  const stop = useCallback(() => {
    stream?.getTracks().forEach((t) => t.stop())
    setStream(null)
  }, [stream])

  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream])

  const start = async () => {
    setError(null)
    setImage(null)
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } })
      setStream(s)
      if (videoRef.current) {
        videoRef.current.srcObject = s
        await videoRef.current.play()
      }
    } catch (err) {
      setError(`Camera unavailable (${(err as Error).message}). Upload a photo instead.`)
    }
  }

  // QR scanning loop
  useEffect(() => {
    if (!onQr || !stream) return
    let raf = 0
    let last = ''
    const tick = () => {
      const v = videoRef.current
      const c = canvasRef.current
      if (v && c && v.readyState >= 2) {
        c.width = v.videoWidth
        c.height = v.videoHeight
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          ctx.drawImage(v, 0, 0)
          const img = ctx.getImageData(0, 0, c.width, c.height)
          const code = jsQR(img.data, img.width, img.height)
          if (code?.data && code.data !== last) {
            last = code.data
            onQr(code.data)
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [onQr, stream])

  useImperativeHandle(ref, () => ({
    frame: () => {
      if (image) return image
      const v = videoRef.current
      const c = canvasRef.current
      if (!v || !c || !stream) return null
      c.width = v.videoWidth
      c.height = v.videoHeight
      c.getContext('2d')?.drawImage(v, 0, 0)
      return c
    },
  }))

  const onFile = async (file: File | undefined) => {
    if (!file) return
    stop()
    try {
      const img = await fileToImage(file)
      setImage(img)
      if (onQr && canvasRef.current) {
        const c = canvasRef.current
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        const ctx = c.getContext('2d')
        ctx?.drawImage(img, 0, 0)
        const data = ctx?.getImageData(0, 0, c.width, c.height)
        const code = data ? jsQR(data.data, data.width, data.height) : null
        if (code?.data) onQr(code.data)
        else setError('No QR code found in that image.')
      }
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div>
      <div className="relative flex items-center justify-center overflow-hidden rounded-lg bg-slate-900" style={{ height }}>
        <video ref={videoRef} muted playsInline className={stream ? 'h-full w-full object-cover' : 'hidden'} />
        {image && !stream && <img src={image.src} alt="Uploaded" className="h-full w-full object-contain" />}
        {!stream && !image && <div className="text-sm text-slate-400">Camera off</div>}
        <canvas ref={canvasRef} className="hidden" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {stream ? (
          <Button variant="secondary" size="sm" onClick={stop}>
            <CameraOff className="size-4" /> Stop camera
          </Button>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => void start()}>
            <CameraIcon className="size-4" /> Start camera
          </Button>
        )}
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset hover:bg-slate-50">
          <Upload className="size-4" /> Upload photo
          <input type="file" accept="image/*" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
      </div>
      {error && <div className="mt-2 text-xs text-amber-700">{error}</div>}
    </div>
  )
})
