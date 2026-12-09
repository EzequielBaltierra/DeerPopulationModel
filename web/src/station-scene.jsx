import React, { Suspense, useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Box3, Vector3 } from 'three'
import { Device } from './intro.jsx'
import { stationPoint } from './stations.jsx'
import { hashUnit, sampleDiffuseNodes } from './diffuse-node-map.js'
import { createPine } from './procedural-pine.js'
import { createPilotBirch } from './procedural-birch-pilot.js'
import { applyDistanceHaze } from './distance-haze.js'

export function StationObjects({ terrain, station, active }) {
  const tree = useMemo(() => {
    const seed = station.treeSeed ?? (station.id === 'Station 02' ? 2071 : 2048)
    const rootDepth = station.rootDepth ?? 0
    const model = station.tree === 'pine' ? createPine(seed, { rootDepth }) : createPilotBirch(seed, { pattern: station.treePattern, maturity: 0.95 })
    const scale = station.treeHeight ? station.treeHeight / (new Box3().setFromObject(model.object).getSize(new Vector3()).y - rootDepth) : 1
    const rotation = (station.treeYaw ?? station.yaw) - station.yaw
    model.object.scale.setScalar(scale)
    model.object.rotation.y = rotation
    const { center, radius } = model.trunkAt(1.47 / scale)
    center.multiplyScalar(scale).applyAxisAngle(new Vector3(0, 1, 0), rotation)
    model.object.traverse(node => {
      if (node.isMesh) applyDistanceHaze(node.material, terrain.effects.haze, 0.13)
    })
    return { ...model, center, radius: radius * scale }
  }, [station, terrain])
  useEffect(() => () => tree.dispose(), [tree])
  const { center, radius } = tree
  const rig = useRef()
  useFrame(() => {
    rig.current.position.y = terrain.renderedGround(station.x, station.z) - 0.03
    tree.windTime.value = terrain.effects.waterTime.value
  })
  return <group ref={rig} position={[station.x, terrain.renderedGround(station.x, station.z) - 0.03, station.z]} rotation-y={station.yaw}>
    <primitive object={tree.object} />
    <group position={center}>
      <mesh>
        <cylinderGeometry args={[radius + 0.012, radius + 0.012, 0.047, 24, 1, true]} />
        <meshStandardMaterial color="#322e24" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0, radius + 0.026]}>
        <boxGeometry args={[0.18, 0.065, 0.105]} />
        <meshStandardMaterial color="#383025" roughness={0.94} />
      </mesh>
      <Suspense fallback={null}>
        <Device device={[0, 0.03, radius + 0.095]} height={0.34} scaleX={1.17} />
      </Suspense>
    </group>
    {active && <pointLight position={[-0.45, 1.95, 1.25]} distance={4} intensity={1.08} color="#ffe6c0" />}
  </group>
}

export function stationPlants(terrain, station) {
  const plants = station.planting.map(([species, lx, lz, scale], i) => {
    const [x, z] = stationPoint(station, lx, lz)
    return { species, x, z, scale, variation: i * 0.17, angle: i * 1.8 }
  }).filter(point => !terrain.isWater(point.x, point.z))

  const bounds = [-terrain.width / 2, -terrain.depth / 2, terrain.width / 2, terrain.depth / 2]
  for (const [i, [species, x, z, radiusMeters, count, scale]] of (station.understory ?? []).entries()) {
    const key = station.id + ':' + i
    const seed = station.treeSeed ?? 2028
    const points = sampleDiffuseNodes({
      center: { x, z }, seed, species, count, radiusMeters, nodeKey: key,
      minimumSpacingMeters: species === 'flowers' ? 0.96 : 0.60,
      bounds, attemptLimit: count * 28,
      weightAt(px, pz) {
        const cover = terrain.habitatAt(px, pz)
        if (cover < 1 || cover > 4 || terrain.isWater(px, pz) || Math.hypot(px - station.x, pz - station.z) < 1.3) return 0
        return terrain.sourceSlope(px, pz) <= (species === 'flowers' ? 0.43 : 0.53) ? 1 : 0
      },
    })
    for (const point of points) {
      const size = 0.85 + 0.30 * hashUnit(seed, point.id, 'scale')
      plants.push({ ...point, species, scale: scale * size })
    }
  }
  return plants
}



