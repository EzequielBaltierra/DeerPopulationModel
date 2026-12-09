import React, { useEffect, useMemo, useRef } from 'react'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { AnimationMixer, MathUtils } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { makeDeerSightline, planDeerCrossing } from './deer-crossing.js'

const deerUrl = new URL('./models/deer.glb', window.location.href).href
const deerCount = 14
const clipNames = { idle: 'Deer_001_idle', walk: 'Deer_001_walk', run: 'Deer_001_run' }
const speeds = { idle: 0, walk: 2.5, run: 6.4 }

function createDeerInstance(gltf, scale = 1.25) {
  const root = cloneSkeleton(gltf.scene)
  root.scale.setScalar(scale)
  const mixer = new AnimationMixer(root)
  const actions = {}
  for (const [key, name] of Object.entries(clipNames)) {
    const clip = gltf.animations.find(item => item.name === name)
    if (clip) actions[key] = mixer.clipAction(clip)
  }
  return { root, mixer, actions }
}

function randomRange(min, max) {
  return min + Math.random() * (max - min)
}

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function pickDryPoint(terrain, centerX, centerZ, minRadius, maxRadius) {
  const halfW = terrain.width / 2 - 20
  const halfD = terrain.depth / 2 - 20
  for (let attempt = 0; attempt < 30; attempt++) {
    const angle = Math.random() * Math.PI * 2
    const radius = randomRange(minRadius, maxRadius)
    const x = MathUtils.clamp(centerX + Math.cos(angle) * radius, -halfW, halfW)
    const z = MathUtils.clamp(centerZ + Math.sin(angle) * radius, -halfD, halfD)
    if (!terrain.isWater(x, z)) return [x, z]
  }
  return [MathUtils.clamp(centerX, -halfW, halfW), MathUtils.clamp(centerZ, -halfD, halfD)]
}

function setAction(creature, nextState, fadeSeconds = 0.35) {
  const next = creature.actions[nextState]
  const prev = creature.actions[creature.state]
  if (next && next !== prev) {
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play()
    if (prev) prev.crossFadeTo(next, fadeSeconds, true)
  }
  creature.state = nextState
}

function assignNextTask(creature, terrain, forceMove = false) {
  const roll = Math.random()
  const nextState = forceMove
    ? (roll < 0.85 ? 'walk' : 'run')
    : (roll < 0.36 ? 'idle' : roll < 0.86 ? 'walk' : 'run')
  setAction(creature, nextState)
  if (nextState === 'idle') {
    creature.timer = randomRange(2.2, 5.8)
    return
  }
  const [minR, maxR] = nextState === 'run' ? [22, 56] : [14, 42]
  const [tx, tz] = pickDryPoint(terrain, creature.x, creature.z, minR, maxR)
  creature.targetX = tx
  creature.targetZ = tz
  creature.timer = nextState === 'run' ? randomRange(2.5, 5.0) : randomRange(6, 13)
}

function AnimatedDeerHerd({ terrain }) {
  const gltf = useLoader(GLTFLoader, deerUrl)
  const { invalidate } = useThree()

  const herd = useMemo(() => {
    return Array.from({ length: deerCount }, (_, index) => {
      const { root, mixer, actions } = createDeerInstance(gltf, randomRange(1.15, 1.38))
      const [x, z] = pickDryPoint(terrain, 0, 0, 20, 560)
      const y = terrain.surfaceY(x, z)
      const yaw = Math.random() * Math.PI * 2
      root.position.set(x, y, z)
      root.rotation.set(0, yaw, 0, 'YXZ')

      const creature = {
        root, mixer, actions,
        x, z, yaw, pitch: 0,
        targetX: x, targetZ: z,
        state: 'idle', timer: 0,
      }
      if (actions.idle) {
        actions.idle.play()
        actions.idle.time = Math.random() * (actions.idle.getClip().duration || 5)
      }
      assignNextTask(creature, terrain, index % 2 === 0)
      return creature
    })
  }, [gltf, terrain])

  useEffect(() => {
    return () => {
      for (const creature of herd) {
        creature.mixer.stopAllAction()
        creature.mixer.uncacheRoot(creature.root)
      }
    }
  }, [herd])

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const clock = window.setInterval(() => {
      if (!document.hidden && !reducedMotion.matches) invalidate()
    }, 1000 / 24)
    return () => window.clearInterval(clock)
  }, [invalidate])

  useFrame((_, delta) => {
    const dt = Math.min(delta || 1 / 24, 0.1)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const halfW = terrain.width / 2 - 12
    const halfD = terrain.depth / 2 - 12

    for (const creature of herd) {
      if (!reducedMotion) creature.mixer.update(dt)
      creature.timer -= dt
      if (creature.state !== 'idle' && !reducedMotion) {
        const dx = creature.targetX - creature.x
        const dz = creature.targetZ - creature.z
        const dist = Math.hypot(dx, dz)
        if (dist < 1.6 || creature.timer <= 0) {
          assignNextTask(creature, terrain)
        } else {
          const desiredYaw = Math.atan2(dx, dz)
          const yawDiff = wrapAngle(desiredYaw - creature.yaw)
          const maxTurn = 3.2 * dt
          creature.yaw = wrapAngle(creature.yaw + MathUtils.clamp(yawDiff, -maxTurn, maxTurn))
          const step = speeds[creature.state] * dt
          const nx = MathUtils.clamp(creature.x + Math.sin(creature.yaw) * step, -halfW, halfW)
          const nz = MathUtils.clamp(creature.z + Math.cos(creature.yaw) * step, -halfD, halfD)
          if (terrain.isWater(nx, nz)) {
            assignNextTask(creature, terrain, true)
          } else {
            creature.x = nx
            creature.z = nz
          }
        }
      } else if (creature.timer <= 0 && !reducedMotion) {
        assignNextTask(creature, terrain)
      }

      const y = terrain.surfaceY(creature.x, creature.z)
      const fx = Math.sin(creature.yaw) * 0.65
      const fz = Math.cos(creature.yaw) * 0.65
      const slopePitch = MathUtils.clamp(
        -Math.atan2(terrain.surfaceY(creature.x + fx, creature.z + fz) - terrain.surfaceY(creature.x - fx, creature.z - fz), 1.3),
        -0.45,
        0.45,
      )
      creature.pitch = MathUtils.lerp(creature.pitch, slopePitch, 1 - Math.exp(-8 * dt))
      creature.root.position.set(creature.x, y, creature.z)
      creature.root.rotation.set(creature.pitch, creature.yaw, 0, 'YXZ')
    }
  })

  return <>
    {herd.map((creature, index) => <primitive key={index} object={creature.root} />)}
  </>
}

function AnimatedStationDeer({ terrain }) {
  const gltf = useLoader(GLTFLoader, deerUrl)
  const { invalidate } = useThree()
  const actor = useMemo(() => {
    const deer = { ...createDeerInstance(gltf, 1.28), state: 'idle', sightline: makeDeerSightline() }
    deer.root.visible = false
    return deer
  }, [gltf])
  const crossing = useRef({ next: performance.now() + 4500, route: null, index: 1 })
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const timer = window.setInterval(() => {
      if (!document.hidden && !reduced.matches) invalidate()
    }, 1000 / 24)
    return () => {
      window.clearInterval(timer)
      actor.mixer.stopAllAction()
      actor.mixer.uncacheRoot(actor.root)
    }
  }, [actor, invalidate])

  useFrame(({ camera }, delta) => {
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const state = crossing.current
    const now = performance.now()
    const dt = Math.min(delta || 1 / 24, 0.1)
    if (now < state.next) return
    const root = actor.root
    if (!state.route) {
      const route = planDeerCrossing(camera, terrain, actor.sightline)
      if (!route) {
        state.next = now + 1800
        return
      }
      const [start, target] = route
      root.position.set(start.x, start.y, start.z)
      root.rotation.y = Math.atan2(target.x - start.x, target.z - start.z)
      setAction(actor, 'walk', 0)
      actor.actions.walk?.setEffectiveTimeScale(0.65)
      state.route = route
      state.index = 1
      root.visible = true
      return
    }
    actor.mixer.update(dt)
    const target = state.route[state.index]
    const dx = target.x - root.position.x
    const dz = target.z - root.position.z
    const distance = Math.hypot(dx, dz)
    if (distance <= 0.13) {
      if (state.index === 1) {
        state.index++
        return
      }
      actor.sightline.update(camera)
      if (actor.sightline.visible(root.position.x, root.position.y, root.position.z)) {
        setAction(actor, 'idle')
        // A spectator may turn and see the exit. Keep the deer until it is offscreen again.
        state.next = now + 250
      } else {
        root.visible = false
        state.route = null
        state.next = now + randomRange(8000, 15000)
      }
      return
    }
    const step = Math.min(distance, dt * 1.65)
    const x = root.position.x + dx * step / distance
    const z = root.position.z + dz * step / distance
    root.rotation.y += MathUtils.clamp(wrapAngle(Math.atan2(dx, dz) - root.rotation.y), -3 * dt, 3 * dt)
    root.position.set(x, terrain.renderedGround(x, z), z)
  })

  return <primitive object={actor.root} />
}

function AnimatedDeerPreview({ terrain, preview }) {
  const gltf = useLoader(GLTFLoader, deerUrl)
  const { invalidate } = useThree()
  const anim = preview.deerAnim || 'idle'

  const actor = useMemo(() => {
    const instance = createDeerInstance(gltf, 1.25)
    return { ...instance, state: 'idle' }
  }, [gltf])

  useEffect(() => {
    if (actor.actions.idle) actor.actions.idle.play()
    invalidate()
    return () => {
      actor.mixer.stopAllAction()
      actor.mixer.uncacheRoot(actor.root)
    }
  }, [actor, invalidate])

  useEffect(() => {
    setAction(actor, anim, 0.25)
    invalidate()
  }, [actor, anim, invalidate])

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const clock = window.setInterval(() => {
      if (!document.hidden && !reducedMotion.matches) invalidate()
    }, 1000 / 24)
    return () => window.clearInterval(clock)
  }, [invalidate])

  useFrame((_, delta) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    actor.mixer.update(Math.min(delta || 1 / 24, 0.1))
  })

  const y = terrain.surfaceY(preview.x, preview.z)
  return <group position={[preview.x, y, preview.z]}>
    <primitive object={actor.root} />
    <pointLight position={[2.2, 3.2, 2.5]} intensity={75} color="#ffe0b0" distance={16} decay={2} />
  </group>
}



const NoDeerAsset = () => null
export const DeerHerd = __WENDELL_HAS_DEER__ ? AnimatedDeerHerd : NoDeerAsset
export const StationDeer = __WENDELL_HAS_DEER__ ? AnimatedStationDeer : NoDeerAsset
export const DeerPreview = __WENDELL_HAS_DEER__ ? AnimatedDeerPreview : NoDeerAsset
