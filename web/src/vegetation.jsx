import React, { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  Box3, BufferAttribute, Color, Frustum, Group, IcosahedronGeometry, Matrix4,
  InstancedMesh, MeshStandardMaterial, Object3D, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { compilePage, plantDetail, vegetationTier } from './vegetation-placement.js'
import { stationPlants } from './station-scene.jsx'
import { stations } from './stations.jsx'
import { createLandscapePlants } from './landscape-plants.js'
import { chooseBirchPattern } from './procedural-birch-pilot.js'
import { applyDistanceHaze, hazeFar } from './distance-haze.js'

const entranceFraming = [
  ['fern', 0.8, 0.84, 1.5, 0.6],
  ['fern', 1.4, 1.82, 1.2, 1.8],
  ['grass', 1.8, 2.7, 1.4, 2.3],
  ['grass', 1.3, 3.5, 1.3, 4.6],
  ['birch', 5.65, 7.2, 1.30, 3.1],
]

const speciesList = ['pine', 'birch', 'fern', 'flowers', 'grass']

function grassGeometry(detailed) {
  const parts = []
  const blades = detailed ? 7 : 4
  for (let i = 0; i < blades; i++) {
    const angle = i * 2.4
    const shape = new IcosahedronGeometry(1, 0)
    const blade = shape.toNonIndexed()
    shape.dispose()
    blade.scale(0.025, 0.21 + i * 0.025, 0.022).rotateX(0.62).rotateY(angle)
      .translate(Math.sin(angle) * 0.10, 0.19 + i * 0.019, Math.cos(angle) * 0.10)
    const colors = new Float32Array(blade.attributes.position.count * 3)
    const tint = new Color(i % 2 ? '#8b995d' : '#81925a')
    for (let j = 0; j < blade.attributes.position.count; j++) tint.toArray(colors, j * 3)
    blade.setAttribute('color', new BufferAttribute(colors, 3))
    parts.push(blade)
  }
  const geometry = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  return geometry
}

function makeBatches(terrain, parent, assets, points, tier, closeTo) {
  const group = new Group()
  const transform = new Object3D()
  const tint = new Color()
  for (const species of speciesList) {
    const tree = species === 'pine' || species === 'birch'
    const threshold = tier === 2 ? 1 : tier === 1 ? (tree ? 0.58 : species === 'flowers' ? 0.32 : species === 'fern' ? 0.23 : 0.13) : 0.46
    const selected = points.filter(p => p.species === species
      && (tier !== 0 || tree) && (tier === 2 || (tier > 0 && p.primary) || p.rank <= threshold))
    if (!selected.length) continue
    const plant = assets.procedural[species]
    function addBatch(list, geometry, material, size = 1, detailed = false) {
      if (!list.length) return
      const mesh = new InstancedMesh(geometry, material, list.length)
      mesh.name = species + (detailed ? " foliage" : " instance")
      list.forEach((p, i) => {
        transform.position.set(p.x, terrain.renderedGround(p.x, p.z) - (tree ? 0.08 : 0.03), p.z)
        transform.rotation.y = p.angle
        const height = p.scale * size
        // Broader, mature trees keep their caliper as the instance switches LOD.
        const width = species === 'birch' ? 0.73 + 0.70 * (p.caliper ?? p.variation) : 1
        transform.scale.set(height * width, height, height * width)
        transform.updateMatrix()
        mesh.setMatrixAt(i, transform.matrix)
        mesh.setColorAt(i, tint.setScalar(0.89 + p.variation * 0.23))
      })
      mesh.computeBoundingSphere()
      mesh.boundingSphere.radius += 0.25
      group.add(mesh)
    }

    if (!plant) {
      addBatch(selected, assets.grass[Number(tier === 2)], assets.material)
    } else {
      const groups = { near: [], mid: [], far: [] }
      if (closeTo) {
        const ordered = selected.map(p => ({
          p, distance: Math.hypot(closeTo.x - p.x, closeTo.z - p.z,
            closeTo.y - terrain.surfaceY(p.x, p.z, false) - (tree ? 4 : 0.4)),
        }))
          .sort((a, b) => a.distance - b.distance)
        for (const { p, distance } of ordered) {
          const lod = plantDetail(distance, tree)
          const nearLimit = species === 'birch' ? 3 : 6
          const midLimit = species === 'birch' ? 8 : 16
          if (lod === 'near' && groups.near.length < nearLimit) groups.near.push(p)
          else if (lod !== 'far' && groups.mid.length < midLimit) groups.mid.push(p)
          else groups.far.push(p)
        }
      } else {
        groups[closeTo === undefined ? 'near' : 'far'] = selected
      }
      for (const [lod, list] of Object.entries(groups)) {
        if (!list.length) continue
        const variants = Map.groupBy(list, p => species === 'birch' ? chooseBirchPattern(p.variant ?? p.variation) : 'default')
        for (const [pattern, members] of variants) {
          const { levels, heightScale } = plant.variants[pattern]
          for (const { geometry, material } of levels[lod].meshes) {
            addBatch(members, geometry, material, heightScale, lod !== 'far')
          }
        }
      }
    }
  }
  parent.add(group)
  return group
}

function removeBatch(root, group) {
  if (!group) return
  root.remove(group)
  for (const mesh of group.children) mesh.dispose()
}

export function Vegetation({ terrain, entrance, station }) {
  const invalidate = useThree(state => state.invalidate)
  const state = useMemo(() => {
    const metadata = terrain.manifest.vegetationNodes
    const exclusions = (entrance ? [{ x: entrance.rigOrigin[0], z: entrance.rigOrigin[2], radius: 9 }] : [])
      .concat(stations.map(site => ({ ...site, radius: site.clearingRadius ?? 11 })))
    const root = new Group()
    const authored = new Group()
    root.add(authored)
    // Coordinates form half-open tiles measured east and south from the raster origin.
    const w = terrain.width * metadata.tileCells / (terrain.manifest.columns - 1)
    const d = terrain.depth * metadata.tileCells / (terrain.manifest.rows - 1)
    const pages = Object.entries(metadata.tiles).map(([key, url]) => {
      const [col, row] = key.split(',').map(Number)
      const x0 = col * w - terrain.width / 2
      const z0 = row * d - terrain.depth / 2
      const x1 = Math.min(x0 + w, terrain.width / 2)
      const z1 = Math.min(z0 + d, terrain.depth / 2)
      const box = new Box3(new Vector3(x0 - 16, 0, z0 - 16),
        new Vector3(x1 + 16, terrain.relief * (terrain.manifest.elevationRange[1] - terrain.manifest.elevationRange[0]) + 20, z1 + 16))
      const neighbors = [-1, 0, 1].flatMap(dz => [-1, 0, 1].map(dx => (col + dx) + ',' + (row + dz)))
      return { key, url, x0, z0, x1, z1, box, neighbors }
    })
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.96 })
    applyDistanceHaze(material, terrain.effects.haze, 0.15)
    return { root, authored, metadata, exclusions, pages, frustum: new Frustum(), projection: new Matrix4(), assets: {
      procedural: createLandscapePlants(metadata.seed, terrain.effects.haze),
      material,
      grass: [grassGeometry(false), grassGeometry(true)],
    } }
  }, [terrain, entrance])

  useEffect(() => {
    const controller = new AbortController()
    state.controller = controller
    return () => {
      controller.abort()
      for (const page of state.pages) removeBatch(state.root, page.group)
      for (const group of [...state.authored.children]) removeBatch(state.authored, group)
      for (const geometry of state.assets.grass) geometry.dispose()
      Object.values(state.assets.procedural).forEach(plant => plant.dispose())
      state.assets.material.dispose()
    }
  }, [state])

  useFrame(({ camera }) => {
    for (const plant of Object.values(state.assets.procedural)) plant.setTime(terrain.effects.waterTime.value)
    const detail = terrain.detailVersion()
    if (state.station !== station || state.detail !== detail) {
      for (const group of [...state.authored.children]) removeBatch(state.authored, group)
      const authored = station ? stationPlants(terrain, station) : []
      if (entrance) {
        const [x, , z] = entrance.rigOrigin
        for (const [species, dx, dz, scale, angle] of entranceFraming) {
          if (!terrain.isWater(x + dx, z + dz)) authored.push({ species, x: x + dx, z: z + dz, scale, angle, variation: 0.5 })
        }
      }
      if (authored.length) makeBatches(terrain, state.authored, state.assets, authored, 2)
      state.station = station
      state.detail = detail
    }
    const now = performance.now()
    if (now < (state.nextUpdate ?? 0)) return
    state.nextUpdate = now + 150
    const { x, y, z } = camera.position
    const near = []
    state.frustum.setFromProjectionMatrix(state.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (const page of state.pages) {
      const distance = Math.hypot(Math.max(page.x0 - x, x - page.x1, 0), Math.max(page.z0 - z, z - page.z1, 0))
      if (distance <= hazeFar) near.push({ page, distance, priority: distance + (distance < 115 || state.frustum.intersectsBox(page.box) ? 0 : 600) })
      else if (page.group) {
        removeBatch(state.root, page.group)
        page.group = null
      }
    }
    near.sort((a, b) => a.priority - b.priority)
    const signal = state.controller?.signal
    if (!signal || signal.aborted) return
    let started = 0
    let built = 0
    let deferred = false
    for (const { page, distance } of near) {
      if (!page.points && !page.loading && !page.error && started < 2 && (state.loading ?? 0) < 4) {
        started++
        state.loading = (state.loading ?? 0) + 1
        page.loading = true
        fetch(terrain.resolve(page.url), { signal }).then(response => {
          if (!response.ok) throw new Error('Vegetation tile HTTP ' + response.status)
          return response.json()
        }).then(data => {
          if (!signal.aborted) page.points = compilePage(terrain, state.metadata, data, page, state.exclusions)
        }).catch(error => {
          if (!signal.aborted) {
            page.error = true
            console.warn('Skipping vegetation tile', page.key, error)
          }
        }).finally(() => {
          page.loading = false
          state.loading--
          if (!signal.aborted) { state.nextUpdate = 0; invalidate() }
        })
      }
      if (!page.points) continue
      const tier = vegetationTier(distance, y - terrain.surfaceY(x, z))
      const center = tier > 0 && distance < 165
        ? { x: Math.round(x / 12) * 12, y: Math.round(y / 12) * 12, z: Math.round(z / 12) * 12 } : null
      const stamp = page.neighbors.map(key => terrain.regionStride(key)).join() + (center ? ':' + center.x + ',' + center.y + ',' + center.z : '')
      if (page.group && page.tier === tier && page.stamp === stamp && page.detail === detail) continue
      if (built >= 3) { deferred = true; continue }
      built++
      removeBatch(state.root, page.group)
      page.group = makeBatches(terrain, state.root, state.assets, page.points, tier, center)
      page.tier = tier
      page.stamp = stamp
      page.detail = detail
    }
    if (deferred) { state.nextUpdate = 0; invalidate() }
  })
  return <primitive object={state.root} />
}











