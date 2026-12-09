import { hashUnit, sampleDiffuseNodes } from './diffuse-node-map.js'

export const habitatWeights = {
  pine: [0, 1, 0.38, 0.24, 0.12],
  birch: [0, 0.38, 1, 0.26, 0.18],
  fern: [0, 0.76, 0.89, 0.54, 0.20],
  flowers: [0, 0.04, 0.10, 0.34, 1],
  grass: [0, 0.18, 0.32, 0.72, 1],
}

export function habitatWeight(species, cover, slope) {
  const maxSlope = species === 'pine' || species === 'birch' ? 0.70 : 0.53
  return (habitatWeights[species]?.[cover] ?? 0)
    * Math.max(0, Math.min(1, (maxSlope - slope) / 0.24))
}

export function projectedPlant(bounds, record) {
  const [west, south, east, north] = bounds
  return { x: record.x - (west + east) / 2, z: (south + north) / 2 - record.z }
}

export function vegetationTier(distance, height) {
  if (distance < 115 && height < 50) return 2
  if (distance < 360) return 1
  return 0
}

export function plantDetail(distance, tree) {
  if (distance < (tree ? 42 : 18)) return 'near'
  if (distance < (tree ? 160 : 54)) return 'mid'
  return 'far'
}

export function compilePage(terrain, metadata, data, area, exclusions) {
  const result = []
  const { seed } = metadata
  const bounds = [-terrain.width / 2, -terrain.depth / 2, terrain.width / 2, terrain.depth / 2]
  const coverWeight = (species, x, z) => {
    if (exclusions.some(site => Math.hypot(site.x - x, site.z - z) < site.radius)) return 0
    const cover = terrain.habitatAt(x, z)
    const waterDistance = terrain.waterDistance?.(x, z) ?? Infinity
    if (cover < 1 || cover > 4 || waterDistance === 0) return 0
    const slope = terrain.sourceSlope(x, z)
    const bankWeight = species === 'flowers' && waterDistance >= 4 && waterDistance <= 22
      ? 0.85 * Math.max(0, 1 - slope / 0.36) : 0
    return Math.max(bankWeight, habitatWeight(species, cover, slope))
  }
  function add(species, point, id, primary = false) {
    const rank = hashUnit(seed, id, 'lod')
    result.push({ ...point, species, rank, primary, variation: rank, variant: hashUnit(seed, id, 'variant'), caliper: hashUnit(seed, id, 'caliper'),
      angle: hashUnit(seed, id, 'angle') * Math.PI * 2,
      scale: (primary ? 0.90 : 0.72) + hashUnit(seed, id, 'scale') * (primary ? 1.05 : 0.62) })
  }
  function patch(species, center, id, count, radiusMeters, minimumSpacingMeters, weightAt = coverWeight) {
    for (const child of sampleDiffuseNodes({ center, seed, nodeKey: id, species, count, radiusMeters,
      minimumSpacingMeters, bounds, weightAt: (x, z) => weightAt(species, x, z), attemptLimit: count * 15 })) {
      add(species, child, child.id)
    }
  }
  for (const [species, records] of Object.entries(data.species)) {
    for (const record of records) {
      const point = projectedPlant(terrain.manifest.bounds, record)
      const tree = species === 'pine' || species === 'birch'
      if (tree) {
        if (hashUnit(seed, record.id, 'root') < coverWeight(species, point.x, point.z)) add(species, point, record.id, true)
        patch(species, point, record.id + ':grove', 4, 15, 4.3)
        const companion = species === 'pine' ? 'birch' : 'pine'
        if (hashUnit(seed, record.id, 'companion') < 0.37) patch(companion, point, record.id + ':mixed', 1, 11, 5)
        patch('fern', point, record.id + ':understory', 6, 7.8, 0.80)
      } else {
        const settings = metadata.species[species]
        patch(species, point, record.id, species === 'fern' ? 7 : 5,
          settings.diffuseRadiusMeters, settings.diffuseMinimumSpacingMeters)
      }
    }
  }
  function sampleGrid(spacing, name, visit) {
    for (let row = Math.ceil(area.z0 / spacing); row * spacing < area.z1; row++) {
      for (let col = Math.ceil(area.x0 / spacing); col * spacing < area.x1; col++) {
        const id = name + ':' + col + ':' + row
        const x = col * spacing + spacing * (0.16 + 0.68 * hashUnit(seed, id, 'x'))
        const z = row * spacing + spacing * (0.16 + 0.68 * hashUnit(seed, id, 'z'))
        if (x < bounds[2] && z < bounds[3]) visit({ x, z }, id)
      }
    }
  }

  const overstory = result.filter(p => p.species === 'pine' || p.species === 'birch')
  sampleGrid(17, 'canopy', (point, id) => {
    if (!insideForest(point)) return
    const { x, z } = point
    const favored = terrain.habitatAt(x, z) === 1 ? 'pine' : 'birch'
    const species = hashUnit(seed, id, 'mix') < 0.82 ? favored : favored === 'pine' ? 'birch' : 'pine'
    if (hashUnit(seed, id, 'occupancy') >= coverWeight(species, x, z) * 0.90) return
    if (overstory.some(other => Math.abs(other.x - x) < 6.5 && Math.hypot(other.x - x, other.z - z) < 6.5)) return
    add(species, point, id, true)
    overstory.push(point)
    patch('fern', point, id + ':understory', 4, 6, 0.85)
  })

  function insideForest({ x, z }) {
    const cover = terrain.habitatAt(x, z)
    return cover === 1 || cover === 2
  }

  function bankWeight(species, x, z) {
    const distance = terrain.waterDistance(x, z)
    return distance >= 4 && distance <= 22 ? coverWeight(species, x, z) : 0
  }

  if (terrain.waterDistance) {
    sampleGrid(9, 'bank', (point, id) => {
      if (bankWeight('flowers', point.x, point.z) <= 0) return
      if (hashUnit(seed, id, 'occupancy') < 0.67) patch('flowers', point, id, 4, 4.8, 1.20, bankWeight)
    })
  }
  // A separate sparse herb grid fills open ground and retains a smaller woodland presence.
  const spacing = 11
  for (let row = Math.ceil(area.z0 / spacing); row * spacing < area.z1; row++) {
    for (let col = Math.ceil(area.x0 / spacing); col * spacing < area.x1; col++) {
      const id = 'grass:' + col + ':' + row
      const x = Math.min(area.x1 - 0.01, col * spacing + hashUnit(seed, id, 'x') * spacing)
      const z = Math.min(area.z1 - 0.01, row * spacing + hashUnit(seed, id, 'z') * spacing)
      const weight = coverWeight('grass', x, z)
      if (hashUnit(seed, id, 'plot') < weight * 0.75) patch('grass', { x, z }, id, 5, 4.3, 0.7)
    }
  }
  return result.sort((a, b) => (b.primary - a.primary) || (a.rank - b.rank))
}








