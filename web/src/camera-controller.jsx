import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'

import { stationPoint } from './stations.jsx'
import { findGroundPoint, formatMapPoint } from './scouting-coordinates.js'
import { nearestStationPin } from './station-magnet.jsx'

const initialYaw = -0.48
const pitchLimit = MathUtils.degToRad(78)
const fullTurn = 2 * Math.PI
const flightSpeed = 13
const boostSpeed = 33
const meadowsweetFrames = {
  H: { target: 0.50, radius: 1 },
  J: { target: 0.90, radius: 0.31 },
  K: { target: 0.19, radius: 0.54 },
  L: { target: 0.51, radius: 0.68 },
}
const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight',
])
const arrowLook = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
const lookKeys = { KeyJ: [1, 0], KeyL: [-1, 0], KeyI: [0, 1], KeyK: [0, -1] }

function edgeTurn(axis) {
  const deadZone = 0.12
  const pressure = Math.max(0, (Math.abs(axis) - deadZone) / (1 - deadZone))
  return Math.sign(axis) * pressure ** 2
}

function homographyMatrix3d(p0, p1, p2, p3, width, height) {
  const dx1 = p1[0] - p3[0]
  const dy1 = p1[1] - p3[1]
  const dx2 = p2[0] - p3[0]
  const dy2 = p2[1] - p3[1]
  const sx = p0[0] - p1[0] + p3[0] - p2[0]
  const sy = p0[1] - p1[1] + p3[1] - p2[1]
  const det = dx1 * dy2 - dx2 * dy1
  if (Math.abs(det) < 1e-6 || width <= 0 || height <= 0) return ''
  const g = (sx * dy2 - sy * dx2) / det
  const h = (dx1 * sy - dy1 * sx) / det
  const a = (p1[0] - p0[0] + g * p1[0]) / width
  const b = (p2[0] - p0[0] + h * p2[0]) / height
  const c = p0[0]
  const d = (p1[1] - p0[1] + g * p1[1]) / width
  const e = (p2[1] - p0[1] + h * p2[1]) / height
  const f = p0[1]
  const gw = g / width
  const hh = h / height
  return `matrix3d(${a}, ${d}, 0, ${gw}, ${b}, ${e}, 0, ${hh}, 0, 0, 1, 0, ${c}, ${f}, 0, 1)`
}

export function CameraController({ terrain, spectator, fixedView, scouting, station, pins, resetView, opening, preview, placement, displayRef, screenRef, onMapReady }) {
  const { camera, gl, invalidate, setDpr } = useThree()
  const midpoint = (terrain.manifest.elevationRange[1] - terrain.manifest.elevationRange[0]) * terrain.relief / 2
  const motion = useRef({ yaw: initialYaw, pitch: 0, px: 0, py: 0, vx: 0, vy: 0 })
  const eye = useRef(opening ? placement.eye.clone() : new Vector3(0, midpoint, 0))
  const desiredEye = useRef(new Vector3())
  const flight = useRef(new Vector3(0, midpoint, 0))
  const heldKeys = useRef(new Set())
  const flightTime = useRef(null)
  const displacement = useRef(new Vector3())
  const aim = useRef(new Vector3())
  const angles = useRef(new Euler(0, initialYaw, 0, 'YXZ'))
  const targetRotation = useRef(new Quaternion())
  const lookMatrix = useRef(new Matrix4())
  const transitioning = useRef(false)
  const stationTravel = useRef(null)
  const lastStation = useRef(station)
  const lastSpectator = useRef(spectator)
  const mapAngles = useRef({ yaw: initialYaw, pitch: 0 })
  const lastOpening = useRef(opening)
  const lastPreview = useRef(preview)
  const orbit = useRef({ azimuth: 0.68, elevation: 0.16, zoom: 1 })
  const corner = useRef(new Vector3())
  const direction = useRef(new Vector3())
  const resolution = useRef(0)
  const scoutUpdate = useRef(-Infinity)
  const point = useRef(new Vector3())

  useEffect(() => {
    const canvas = gl.domElement.closest('main') || gl.domElement
    function stop() {
      motion.current.px = motion.current.py = 0
      invalidate()
    }
    function steer(event) {
      if (opening || preview || (station && !spectator) || event.pointerType === 'touch' || event.target.closest('button, input, label, aside')) {
        stop()
        return
      }
      if (fixedView && nearestStationPin(pins.current, event.clientX, event.clientY)) {
        stop()
        return
      }
      const { left, top, width, height } = canvas.getBoundingClientRect()
      motion.current.px = MathUtils.clamp(2 * (event.clientX - left) / width - 1, -1, 1)
      motion.current.py = MathUtils.clamp(2 * (event.clientY - top) / height - 1, -1, 1)
      invalidate()
    }
    const keys = heldKeys.current
    function keydown(event) {
      if (opening || (station && !spectator) || preview || event.altKey || event.ctrlKey || event.metaKey
          || event.target.closest?.('button, input, label, select, textarea, [contenteditable], aside')) return
      if ((!fixedView || spectator) && movementKeys.has(event.code)) {
        event.preventDefault()
        keys.add(event.code)
        flightTime.current ??= performance.now()
        invalidate()
      }
      const look = lookKeys[event.code] ?? (fixedView && !spectator ? arrowLook[event.code] : null)
      if (!look) return
      event.preventDefault()
      const m = motion.current
      m.vx = m.vy = 0
      m.yaw = MathUtils.euclideanModulo(m.yaw + look[0] * 0.10, fullTurn)
      m.pitch = MathUtils.clamp(m.pitch + look[1] * 0.08, -pitchLimit, pitchLimit)
      stop()
    }
    function keyup(event) { keys.delete(event.code) }
    function release() { keys.clear(); flightTime.current = null; stop() }
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    canvas.addEventListener('pointermove', steer)
    canvas.addEventListener('pointerleave', stop)
    return () => {
      keys.clear()
      flightTime.current = null
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
      canvas.removeEventListener('pointermove', steer)
      canvas.removeEventListener('pointerleave', stop)
    }
  }, [gl, invalidate, station, opening, preview, fixedView, pins, spectator])

  useEffect(() => {
    if (!preview) return
    const canvas = gl.domElement
    const state = orbit.current
    Object.assign(state, { azimuth: 0.68, elevation: 0.16, zoom: 1 })
    let drag = null
    function pointDown(event) {
      if (event.button !== 0) return
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
      canvas.setPointerCapture(event.pointerId)
      canvas.closest('.viewport')?.focus({ preventScroll: true })
    }
    function pointMove(event) {
      if (!drag || drag.id !== event.pointerId) return
      state.azimuth -= (event.clientX - drag.x) * 0.011
      state.elevation = MathUtils.clamp(state.elevation + (event.clientY - drag.y) * 0.009, -0.07, 1.1)
      transitioning.current = false
      drag.x = event.clientX
      drag.y = event.clientY
      invalidate()
    }
    function pointUp() { drag = null }
    function zoomBy(factor) {
      state.zoom = MathUtils.clamp(state.zoom * factor, 0.55, 2.3)
      transitioning.current = false
      invalidate()
    }
    function wheel(event) {
      event.preventDefault()
      zoomBy(Math.exp(event.deltaY * 0.001))
    }
    function orbitKey(event) {
      if (event.altKey || event.metaKey || event.ctrlKey
          || event.target.closest?.('input, textarea, select, [contenteditable]')) return
      if (['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract'].includes(event.code)) {
        event.preventDefault()
        zoomBy(event.code === 'Equal' || event.code === 'NumpadAdd' ? 1.14 : 1 / 1.14)
        return
      }
      const turn = { ArrowLeft: [-0.14, 0], ArrowRight: [0.14, 0], ArrowUp: [0, 0.10], ArrowDown: [0, -0.10] }[event.code]
      if (!turn || event.target.closest?.('button')) return
      event.preventDefault()
      state.azimuth += turn[0]
      state.elevation = MathUtils.clamp(state.elevation + turn[1], -0.07, 1.1)
      transitioning.current = false
      invalidate()
    }
    canvas.addEventListener('pointerdown', pointDown)
    canvas.addEventListener('pointermove', pointMove)
    canvas.addEventListener('lostpointercapture', pointUp)
    canvas.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', orbitKey)
    invalidate()
    return () => {
      if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id)
      canvas.removeEventListener('pointerdown', pointDown)
      canvas.removeEventListener('pointermove', pointMove)
      canvas.removeEventListener('lostpointercapture', pointUp)
      canvas.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', orbitKey)
    }
  }, [gl, invalidate, preview])

  useEffect(() => {
    flight.current.set(0, midpoint, 0)
    heldKeys.current.clear()
    flightTime.current = null
    let yaw = initialYaw
    let pitch = 0
    if (fixedView) {
      const { x, z, clearance, aimX, aimZ } = fixedView
      flight.current.set(x, terrain.surfaceY(x, z, false) + clearance, z)
      const rise = terrain.surfaceY(aimX, aimZ, false) - flight.current.y
      yaw = Math.atan2(x - aimX, z - aimZ)
      pitch = Math.atan2(rise, Math.hypot(aimX - x, aimZ - z))
    }
    mapAngles.current = { yaw, pitch }
    Object.assign(motion.current, { yaw, pitch, px: 0, py: 0, vx: 0, vy: 0 })
    invalidate()
  }, [resetView, midpoint, invalidate, fixedView, terrain])

  useEffect(() => {
    if (onMapReady) invalidate()
  }, [onMapReady, invalidate])

  useFrame(({ size }, delta) => {
    if (size.width < 1 || size.height < 1) return
    const dt = Math.min(delta || 1 / 60, 0.1)
    const m = motion.current
    if (lastSpectator.current !== spectator) {
      if (spectator) {
        mapAngles.current = { yaw: m.yaw, pitch: m.pitch }
        flight.current.copy(camera.position)
        angles.current.setFromQuaternion(camera.quaternion, 'YXZ')
        Object.assign(m, { yaw: angles.current.y, pitch: angles.current.x, vx: 0, vy: 0 })
      } else if (fixedView) {
        flight.current.set(fixedView.x, terrain.surfaceY(fixedView.x, fixedView.z, false) + fixedView.clearance, fixedView.z)
        Object.assign(m, mapAngles.current, { vx: 0, vy: 0 })
        stationTravel.current = { started: performance.now(), eye: eye.current.clone(), rotation: camera.quaternion.clone() }
      }
      lastSpectator.current = spectator
    }
    if (lastStation.current !== station || lastOpening.current !== opening || lastPreview.current !== preview) {
      if (lastStation.current !== station || (fixedView && lastOpening.current && !opening)) {
        stationTravel.current = { started: performance.now(), eye: eye.current.clone(), rotation: camera.quaternion.clone() }
      }
      lastStation.current = station
      lastOpening.current = opening
      lastPreview.current = preview
      transitioning.current = true
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let turning = false
    let moving = false
    if (opening) {
      const aspect = size.width / Math.max(1, size.height)
      const desktopFraming = MathUtils.smoothstep(aspect, 0.73, 1.17)
      aim.current.copy(placement.device).lerp(placement.aim, desktopFraming * 0.78)
      desiredEye.current.copy(placement.eye).sub(placement.device)
        .multiplyScalar(Math.max(1, 0.64 / Math.max(aspect, 0.25))).add(placement.device)
      if (desktopFraming < 1) {
        aim.current.y += 0.033 * (1 - desktopFraming)
      }
      m.vx = m.vy = 0
    } else if (preview) {
      const state = orbit.current
      const frame = preview.model === 'meadowsweet'
        ? meadowsweetFrames[preview.meadowsweetView] || meadowsweetFrames.H
        : { target: 0.52, radius: 1 }
      const closeupNode = preview.model === 'meadowsweet' && preview.meadowsweetView !== 'H'
        ? preview.diffuseNodes[0] : null
      const focusX = closeupNode?.x ?? preview.x
      const focusZ = closeupNode?.z ?? preview.z
      const y = terrain.surfaceY(focusX, focusZ)
      const targetHeight = preview.height * frame.target
      const modelRadius = preview.height * 2.05 * frame.radius
      const patchRadius = preview.diffuseRadiusMeters && (preview.model === 'fern'
        || (preview.model === 'meadowsweet' && preview.meadowsweetView === 'H'))
        ? (preview.diffuseRadiusMeters + preview.height * 0.25) * 3.2 : 0
      const radius = Math.max(modelRadius, patchRadius) * state.zoom / Math.min(1, camera.aspect)
      const clearanceAngle = Math.asin(MathUtils.clamp((1.65 - targetHeight) / radius, -1, 1))
      const elevation = Math.max(state.elevation, clearanceAngle)
      const horizontal = radius * Math.cos(elevation)
      aim.current.set(focusX, y + targetHeight, focusZ)
      desiredEye.current.set(
        focusX + Math.sin(state.azimuth) * horizontal,
        aim.current.y + Math.sin(elevation) * radius,
        focusZ + Math.cos(state.azimuth) * horizontal,
      )
      m.vx = m.vy = 0
    } else if (station && !spectator) {
      const aspect = size.width / Math.max(1, size.height)
      if (station.view) {
        const { x, z, clearance, aimX, aimZ } = station.view
        desiredEye.current.set(x, terrain.renderedGround(x, z) + clearance, z)
        aim.current.set(aimX, terrain.renderedGround(aimX, aimZ), aimZ)
        if (aspect < 0.8) {
          const distance = Math.hypot(aimX - x, aimZ - z)
          const treeDistance = Math.hypot(station.x - x, station.z - z)
          const framing = 1 - MathUtils.smoothstep(aspect, 0.40, 0.80)
          aim.current.x = MathUtils.lerp(aimX, x + (station.x - x) * distance / treeDistance, framing)
          aim.current.z = MathUtils.lerp(aimZ, z + (station.z - z) * distance / treeDistance, framing)
        }
      } else {
        const [lx, ly, lz] = station.eye
        const [x, z] = stationPoint(station, lx, lz * Math.max(1, 0.60 / Math.max(aspect, 0.28)))
        const ground = terrain.renderedGround(station.x, station.z)
        const shift = -(station.treeScreenX ?? 0) * Math.tan(MathUtils.degToRad(38 / 2)) * aspect
        aim.current.set(station.x - (station.z - z) * shift, ground + 1.54, station.z + (station.x - x) * shift)
        desiredEye.current.set(x, Math.max(ground + ly, terrain.renderedGround(x, z) + 1.15), z)
      }
      m.vx = m.vy = 0
    } else {
      const response = 7
      const acceleration = 1 - Math.exp(-response * dt)
      const previousX = m.vx
      const previousY = m.vy
      const horizontal = -0.92 * edgeTurn(m.px)
      m.vx = reducedMotion ? 0 : MathUtils.lerp(previousX, horizontal, acceleration)
      const vertical = -0.66 * edgeTurn(m.py)
      const atLimit = Math.abs(m.pitch) === pitchLimit && Math.sign(vertical) === Math.sign(m.pitch)
      m.vy = reducedMotion || atLimit ? 0 : MathUtils.lerp(m.vy, vertical, acceleration)
      const yawStep = reducedMotion ? 0 : horizontal * dt + (previousX - horizontal) * acceleration / response
      const pitchStep = reducedMotion || atLimit ? 0 : vertical * dt + (previousY - vertical) * acceleration / response
      m.yaw = MathUtils.euclideanModulo(m.yaw + yawStep, fullTurn)
      m.pitch = MathUtils.clamp(m.pitch + pitchStep, -pitchLimit, pitchLimit)
      const keys = heldKeys.current
      const down = (...codes) => Number(codes.some(code => keys.has(code)))
      const forward = down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown')
      const right = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft')
      const rise = down('KeyE') - down('KeyQ')
      const location = flight.current
      if ((!fixedView || spectator) && (forward || right || rise)) {
        // Rotate local flight input into the current view. E and Q stay vertical.
        const step = displacement.current.set(
          right * Math.cos(m.yaw) - forward * Math.sin(m.yaw) * Math.cos(m.pitch),
          rise + forward * Math.sin(m.pitch),
          -right * Math.sin(m.yaw) - forward * Math.cos(m.yaw) * Math.cos(m.pitch),
        )
        const speed = down('ShiftLeft', 'ShiftRight') ? boostSpeed : flightSpeed
        const now = performance.now()
        const elapsed = Math.min((now - (flightTime.current ?? now)) / 1000, 0.35)
        flightTime.current = now
        step.normalize().multiplyScalar(speed * elapsed)
        location.x = MathUtils.clamp(location.x + step.x, -terrain.width / 2 + 3, terrain.width / 2 - 3)
        location.z = MathUtils.clamp(location.z + step.z, -terrain.depth / 2 + 3, terrain.depth / 2 - 3)
        location.y += step.y
        moving = true
      } else flightTime.current = null
      if (!fixedView || spectator) location.y = MathUtils.clamp(location.y, terrain.surfaceY(location.x, location.z) + 1.65,
        (terrain.manifest.elevationRange[1] - terrain.manifest.elevationRange[0]) * terrain.relief + 180)
      desiredEye.current.copy(location)
      turning = Math.abs(m.vx) > 0.001 || Math.abs(m.vy) > 0.001
    }

    // The menu overlay covers the scene switch, so establish the map pose
    // before revealing it instead of running the normal station flight.
    const coveredMap = Boolean(onMapReady && !opening)
    if (coveredMap) stationTravel.current = null
    const travel = stationTravel.current
    const progress = travel && !reducedMotion ? Math.min(1, (performance.now() - travel.started) / 1250) : 1
    const eased = progress * progress * (3 - 2 * progress)
    if (travel) {
      eye.current.lerpVectors(travel.eye, desiredEye.current, eased)
    } else if (coveredMap || ((preview || moving) && !transitioning.current) || reducedMotion || eye.current.distanceToSquared(desiredEye.current) < 0.0025) {
      eye.current.copy(desiredEye.current)
    } else {
      eye.current.lerp(desiredEye.current, 1 - Math.exp(-5 * dt))
    }
    if (station || (!opening && !preview && !fixedView)) {
      eye.current.y = Math.max(eye.current.y, terrain.renderedGround(eye.current.x, eye.current.z) + 0.65)
    }
    camera.position.copy(eye.current)
    terrain.updateLod(camera.position)
    const rotation = targetRotation.current
    if (opening || (station && !spectator) || preview) rotation.setFromRotationMatrix(lookMatrix.current.lookAt(desiredEye.current, aim.current, camera.up))
    else rotation.setFromEuler(angles.current.set(m.pitch, m.yaw, 0, 'YXZ'))
    if (travel) {
      camera.quaternion.slerpQuaternions(travel.rotation, rotation, eased)
      transitioning.current = progress < 1
      if (progress === 1) stationTravel.current = null
    } else if (!coveredMap && transitioning.current && !reducedMotion && camera.quaternion.angleTo(rotation) > 0.002) {
      camera.quaternion.slerp(rotation, 1 - Math.exp(-6 * dt))
    } else {
      camera.quaternion.copy(rotation)
      transitioning.current = Boolean(preview && !eye.current.equals(desiredEye.current))
    }
    const near = (station && !station.view) || (opening && eye.current.distanceToSquared(desiredEye.current) < 1) ? 0.04 : 1
    const fov = opening ? 50 : 38
    if (near !== camera.near || fov !== camera.fov) {
      camera.near = near
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    // Canvas resolution is global. Use the center ray to estimate how far ahead
    // the viewer is looking and use a few stable tiers to avoid resize churn.
    let quality = 1
    if (!opening && !station) {
      const forward = camera.getWorldDirection(direction.current)
      const now = performance.now()
      const readout = scouting?.current
      if (readout && (!readout.textContent || now - scoutUpdate.current >= 160)) {
        scoutUpdate.current = now
        const hit = findGroundPoint(terrain, eye.current, forward)
        const text = 'LOCAL METERS · X EAST · Z SOUTH\nCamera  ' + formatMapPoint(eye.current) + '\nAim     ' + formatMapPoint(hit)
        if (readout.textContent !== text) readout.textContent = text
      }
      let hit = Infinity
      for (let distance = 1; distance <= 550; distance = distance * 1.38 + 2) {
        const x = eye.current.x + forward.x * distance
        const z = eye.current.z + forward.z * distance
        if (Math.abs(x) > terrain.width / 2 || Math.abs(z) > terrain.depth / 2) break
        if (eye.current.y + forward.y * distance <= terrain.surfaceY(x, z)) {
          hit = distance
          break
        }
      }
      quality = hit < 100 ? 1 : hit < 380 ? 0.92 : 0.82
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25) * quality
    if (resolution.current !== dpr) {
      resolution.current = dpr
      setDpr(dpr)
    }
    if (opening && displayRef.current && screenRef?.current) {
      const ready = !transitioning.current && eye.current.equals(desiredEye.current)
      const mesh = screenRef.current
      mesh.updateWorldMatrix(true, false)
      const { width, height } = mesh.geometry.parameters
      const hw = width / 2
      const hh = height / 2
      const project = (lx, ly) => {
        const projected = corner.current.set(lx, ly, 0).applyMatrix4(mesh.matrixWorld).project(camera)
        return [(projected.x + 1) * size.width / 2, (1 - projected.y) * size.height / 2]
      }
      const p0 = project(-hw, hh)
      const p1 = project(hw, hh)
      const p2 = project(-hw, -hh)
      const p3 = project(hw, -hh)
      const el = displayRef.current
      const matrix = homographyMatrix3d(p0, p1, p2, p3, el.offsetWidth || 650, el.offsetHeight || 312)
      el.style.opacity = ready ? '1' : '0'
      if (matrix) el.style.transform = matrix
    }

    if (pins.current.size) {
      const main = gl.domElement.closest('main')
      const keyPanel = main?.querySelector('.keybind-hint')?.getBoundingClientRect()
      const drawer = main?.querySelector('.dev-drawer.is-open')?.getBoundingClientRect()
      const panel = main?.querySelector('.attributions-trigger')?.getBoundingClientRect()
      const left = gl.domElement.getBoundingClientRect().left
      const top = gl.domElement.getBoundingClientRect().top
      for (const [site, marker] of pins.current) {
        const position = point.current.set(site.x, terrain.surfaceY(site.x, site.z) + (site.treeHeight ?? 14) + 2.5, site.z).project(camera)
        marker.hidden = Math.abs(position.x) >= 0.98 || Math.abs(position.y) >= 0.98 || position.z <= -1 || position.z >= 1
        if (marker.hidden) continue
        const anchorX = (position.x + 1) * size.width / 2
        const anchorY = (1 - position.y) * size.height / 2
        const halfWidth = marker.offsetWidth / 2
        const halfHeight = marker.offsetHeight / 2
        let x = MathUtils.clamp(anchorX, halfWidth + 8, size.width - halfWidth - 8)
        let y = MathUtils.clamp(anchorY, halfHeight + 8, size.height - halfHeight - 8)
        const overlaps = rect => rect && x + left + halfWidth > rect.left && x + left - halfWidth < rect.right
          && y + top + halfHeight > rect.top && y + top - halfHeight < rect.bottom
        if (overlaps(keyPanel)) y = keyPanel.bottom - top + halfHeight + 8
        if (overlaps(drawer)) x = Math.min(size.width - halfWidth - 8, drawer.right - left + halfWidth + 10)
        if (overlaps(panel)) y = panel.top - top - halfHeight - 8
        marker.style.left = x + 'px'
        marker.style.top = y + 'px'
        const leaderX = anchorX - x
        const leaderY = anchorY - y
        marker.style.setProperty('--station-leader-length', Math.hypot(leaderX, leaderY) + 'px')
        marker.style.setProperty('--station-leader-angle', Math.atan2(leaderY, leaderX) + 'rad')
      }
    }
    if (coveredMap) onMapReady()
    if (moving || turning || transitioning.current || !eye.current.equals(desiredEye.current)) invalidate()
  })
  return null
}






















