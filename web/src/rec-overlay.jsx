import React, { useEffect, useRef } from 'react'

const videoUrl = new URL('./recoverlay-original-keygreen.mp4', window.location.href).href

export function RecOverlay() {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)

  useEffect(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return
    let request
    let active = true
    let lastPaint = -Infinity

    function paint() {
      if (video.readyState < 2) return
      const width = Math.min(640, video.videoWidth)
      const height = Math.round(video.videoHeight * width / video.videoWidth)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      context.drawImage(video, 0, 0, width, height)
      const frame = context.getImageData(0, 0, width, height)
      const pixels = frame.data
      for (let i = 0; i < pixels.length; i += 4) {
        const neutral = Math.max(pixels[i], pixels[i + 2])
        const excess = pixels[i + 1] - neutral
        if (excess <= 24) continue
        pixels[i + 3] = Math.max(0, 255 * (1 - (excess - 24) / 58))
        pixels[i + 1] = neutral + 24
      }
      context.putImageData(frame, 0, 0)
    }

    function step(now) {
      if (!active) return
      if (now - lastPaint >= 32) {
        paint()
        lastPaint = now
      }
      request = requestAnimationFrame(step)
    }

    video.addEventListener('loadeddata', paint)
    video.play().then(() => { if (active) request = requestAnimationFrame(step) }).catch(() => {})
    return () => {
      active = false
      video.removeEventListener('loadeddata', paint)
      video.pause()
      if (request !== undefined) cancelAnimationFrame(request)
    }
  }, [])

  return <>
    <video ref={videoRef} src={videoUrl} muted playsInline loop preload="auto" hidden aria-hidden="true" />
    <canvas ref={canvasRef} className="rec-overlay" aria-hidden="true" />
  </>
}
