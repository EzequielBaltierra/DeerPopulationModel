import React, { useCallback, useEffect, useRef, useState } from 'react'

const zoomMs = 620
const coverMs = 190
const revealMs = 300
const staticVideoUrl = new URL('./staticoverlay.mp4', window.location.href).href

function waitForAnimation(animation, duration) {
  let timeout
  return Promise.race([
    animation.finished,
    new Promise(resolve => {
      // A throttled rendering surface can delay animation finish events.
      timeout = window.setTimeout(() => {
        animation.finish()
        resolve()
      }, duration + 120)
    }),
  ]).finally(() => window.clearTimeout(timeout))
}

function centerDisplay(display, viewport, animations) {
  if (!display || !viewport) return Promise.resolve()
  const bounds = viewport.getBoundingClientRect()
  const screen = display.getBoundingClientRect()
  if (!screen.width || !screen.height) return Promise.resolve()
  const width = display.offsetWidth
  const height = display.offsetHeight
  const scale = 0.98 * Math.min(bounds.width / width, bounds.height / height)
  const left = (bounds.width - width * scale) / 2
  const top = (bounds.height - height * scale) / 2
  const backdropScale = width * scale / screen.width
  const backdropX = bounds.width / 2 - (screen.left - bounds.left + screen.width / 2) * backdropScale
  const backdropY = bounds.height / 2 - (screen.top - bounds.top + screen.height / 2) * backdropScale
  const timing = { duration: zoomMs, easing: 'cubic-bezier(.35, .04, .18, 1)', fill: 'both' }
  const screenZoom = display.animate([
    { transform: getComputedStyle(display).transform },
    { transform: `translate3d(${left}px, ${top}px, 0) scale(${scale})` },
  ], timing)
  const sceneZoom = viewport.animate([
    { transformOrigin: '0 0', transform: 'none' },
    { transformOrigin: '0 0', transform: `translate3d(${backdropX}px, ${backdropY}px, 0) scale(${backdropScale})` },
  ], timing)
  animations.push(screenZoom, sceneZoom)
  return Promise.all([waitForAnimation(screenZoom, zoomMs), waitForAnimation(sceneZoom, zoomMs)])
}

function afterPaint(next) {
  requestAnimationFrame(() => requestAnimationFrame(next))
}

export function useMenuTransition(displayRef, viewportRef, openView) {
  const overlay = useRef(null)
  const video = useRef(null)
  const run = useRef(null)
  const [phase, setPhase] = useState('idle')
  useEffect(() => () => {
    const current = run.current
    run.current = null
    current?.finishMap?.()
    current?.zoomAnimations.forEach(animation => animation.cancel())
    current?.animations.forEach(animation => animation.cancel())
  }, [])

  async function start(destination) {
    if (run.current || !overlay.current) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const wantsMap = destination === 'map' || destination.startsWith('station-')
    const animations = []
    const zoomAnimations = []
    const current = { animations, zoomAnimations, finishMap: null }
    run.current = current
    setPhase('zoom')
    const clip = video.current
    if (!reduced && clip) {
      if (clip.readyState) clip.currentTime = 0
      clip.play().catch(() => {})
    }
    const fade = (from, to, duration) => {
      const animation = overlay.current.animate([{ opacity: from }, { opacity: to }],
        { duration, fill: 'both' })
      animations.push(animation)
      return waitForAnimation(animation, duration)
    }
    try {
      if (!reduced) await centerDisplay(displayRef.current, viewportRef.current, zoomAnimations)
      if (run.current !== current) return
      setPhase('cover')
      await fade(0, 1, reduced ? 100 : coverMs)
      if (run.current !== current) return
      zoomAnimations.forEach(animation => animation.cancel())
      setPhase('loading')
      await new Promise(resolve => {
        if (wantsMap) {
          // Bound the cover if the rendering surface cannot signal a frame.
          const timeout = window.setTimeout(resolve, 4000)
          current.finishMap = () => {
            afterPaint(() => {
              window.clearTimeout(timeout)
              resolve()
            })
          }
        } else afterPaint(resolve)
        openView(destination)
      })
      if (run.current !== current) return
      setPhase('reveal')
      await fade(1, 0, reduced ? 100 : revealMs)
      if (run.current === current && wantsMap) viewportRef.current?.focus({ preventScroll: true })
    } catch (error) {
      if (run.current === current && error.name !== 'AbortError') openView(destination)
    } finally {
      if (run.current === current) {
        run.current = null
        clip?.pause()
        zoomAnimations.forEach(animation => animation.cancel())
        animations.forEach(animation => animation.cancel())
        setPhase('idle')
      }
    }
  }

  const mapReady = useCallback(() => {
    const current = run.current
    const done = current?.finishMap
    if (done) {
      current.finishMap = null
      done()
    }
  }, [])

  return { phase, start, mapReady, isBusy: () => Boolean(run.current), overlay, video }
}

export function MenuTransition({ phase, overlay, video }) {
  return <div ref={overlay} className="initial-loading menu-transition" data-phase={phase}>
    <video ref={video} src={staticVideoUrl}
      preload="auto" muted playsInline loop aria-hidden="true" tabIndex={-1} />
    {phase !== 'idle' && phase !== 'zoom' && <LoadingText />}
  </div>
}

function LoadingText() {
  const [dots, setDots] = useState(1)
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (reduced.matches) return
    const timer = window.setInterval(() => setDots(count => count % 3 + 1), 360)
    return () => window.clearInterval(timer)
  }, [])

  return <span role="status" aria-label="Loading"><span aria-hidden="true">loading{'.'.repeat(dots)}</span></span>
}

export function InitialLoading() {
  return <div className="initial-loading">
    <video autoPlay src={staticVideoUrl} muted playsInline loop aria-hidden="true" tabIndex={-1} />
    <LoadingText />
  </div>
}
