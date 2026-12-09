import { Box3, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createPine } from './procedural-pine.js'
import { birchPatterns, createPilotBirch } from './procedural-birch-pilot.js'
import { createFern } from './procedural-fern.js'
import { createMeadowsweet } from './procedural-meadowsweet.js'
import { applyDistanceHaze } from './distance-haze.js'

const generators = {
  pine: [(seed, lod) => createPine(seed, { lod }), 9.7],
  birch: [(seed, lod, pattern) => createPilotBirch(seed, { lod, pattern }), 8.2, birchPatterns],
  fern: [(seed, lod) => createFern(seed, 'primary', { lod }), 0.65],
  flowers: [(seed, lod) => createMeadowsweet(seed, { lod }), 1.15],
}

function instancingTemplate(model, haze) {
  model.object.updateMatrixWorld(true)
  const parts = new Map()
  const transformed = []
  model.object.traverse(node => {
    if (!node.isMesh) return
    if (!parts.has(node.material)) parts.set(node.material, [])
    const group = parts.get(node.material)
    if (node.matrixWorld.equals(model.object.matrixWorld)) group.push(node.geometry)
    else {
      const copy = node.geometry.clone().applyMatrix4(node.matrixWorld)
      group.push(copy)
      transformed.push(copy)
    }
  })
  const meshes = Array.from(parts, ([material, layers]) => {
    applyDistanceHaze(material, haze, 0.14)
    return {
      material, geometry: layers.length === 1 ? layers[0] : mergeGeometries(layers),
      merged: layers.length > 1,
    }
  })
  return {
    meshes, windTime: model.windTime,
    dispose() {
      for (const mesh of meshes) if (mesh.merged) mesh.geometry.dispose()
      for (const copy of transformed) copy.dispose()
      model.dispose()
    },
  }
}

export function createLandscapePlants(seed, haze = { value: 0 }) {
  return Object.fromEntries(Object.entries(generators).map(([species, [generate, targetHeight, patterns = ['default']]]) => {
    const variants = Object.fromEntries(patterns.map(pattern => {
      const near = generate(seed, 'near', pattern)
      const height = new Box3().setFromObject(near.object).getSize(new Vector3()).y
      const levels = {
        near: instancingTemplate(near, haze),
        mid: instancingTemplate(generate(seed, 'mid', pattern), haze),
        far: instancingTemplate(generate(seed, 'far', pattern), haze),
      }
      return [pattern, { levels, heightScale: targetHeight / height }]
    }))
    const templates = Object.values(variants).flatMap(variant => Object.values(variant.levels))
    return [species, {
      variants,
      setTime(time) { for (const template of templates) template.windTime.value = time },
      dispose() { for (const template of templates) template.dispose() },
    }]
  }))
}



