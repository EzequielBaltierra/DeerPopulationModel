import React, { useEffect, useRef } from 'react'

export function nearestStationPin(pins, x, y, radius = 30) {
  let nearest = null
  for (const [station, button] of pins) {
    if (button.hidden) continue
    const rect = button.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const dx = Math.max(rect.left - x, x - rect.right, 0)
    const dy = Math.max(rect.top - y, y - rect.bottom, 0)
    const distance = Math.hypot(dx, dy)
    if (distance >= radius || (nearest && distance >= nearest.distance)) continue
    nearest = { station, button, rect, distance }
  }
  return nearest
}

export function StationMagnet({ pins, select }) {
  const cursor = useRef(null)

  useEffect(() => {
    const effect = cursor.current
    const main = effect.closest('main')
    const interactive = 'button, input, label, select, textarea, a, aside, .station-panel'
    const eligible = target => target.closest('.station-pin') || !target.closest(interactive)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let pointer
    let frame
    let previousTime
    let dotX
    let dotY

    function clear() {
      pointer = null
      effect.hidden = true
      delete main.dataset.magnet
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = previousTime = undefined
    }

    function update(now) {
      const nearby = nearestStationPin(pins.current, pointer.x, pointer.y)
      if (nearby && !reduced.matches) {
        if (effect.hidden) { dotX = pointer.x; dotY = pointer.y }
        const { rect, distance } = nearby
        const strength = 0.75 * (1 - distance / 30)
        const smoothing = 1 - Math.exp(-15 * Math.min(0.07, (now - (previousTime ?? now - 16)) / 1000))
        dotX += (pointer.x + (rect.left + rect.width / 2 - pointer.x) * strength - dotX) * smoothing
        dotY += (pointer.y + (rect.top + rect.height / 2 - pointer.y) * strength - dotY) * smoothing
        effect.style.left = dotX + 'px'
        effect.style.top = dotY + 'px'
        effect.hidden = false
        main.dataset.magnet = 'true'
      } else {
        effect.hidden = true
        delete main.dataset.magnet
      }
      previousTime = now
      frame = requestAnimationFrame(update)
    }

    function move(event) {
      if (event.pointerType !== 'mouse' || !eligible(event.target)) return clear()
      pointer = { x: event.clientX, y: event.clientY }
      if (frame === undefined) frame = requestAnimationFrame(update)
    }

    function click(event) {
      if (event.button !== 0 || !pointer || !eligible(event.target) || event.target.closest('.station-pin')) return
      const nearby = nearestStationPin(pins.current, event.clientX, event.clientY)
      if (nearby) select(nearby.station)
    }

    main.addEventListener('pointermove', move)
    main.addEventListener('pointerleave', clear)
    main.addEventListener('click', click)
    return () => {
      clear()
      main.removeEventListener('pointermove', move)
      main.removeEventListener('pointerleave', clear)
      main.removeEventListener('click', click)
    }
  }, [pins, select])

  return <span ref={cursor} className="station-magnet-cursor" aria-hidden="true" hidden />
}

