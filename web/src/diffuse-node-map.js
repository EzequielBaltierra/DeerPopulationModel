const previewProfiles = {
  fern: {
    species: 'fern',
    count: 18,
    radiusMeters: 5,
    minimumSpacingMeters: 0.55,
    spacingMeters: 17,
    occupancy: 0.70,
  },
  meadowsweet: {
    species: 'flowers',
    count: 12,
    radiusMeters: 6,
    minimumSpacingMeters: 0.60,
    spacingMeters: 18,
    occupancy: 0.68,
  },
}

export function hashUnit(seed, ...parts) {
  let hash = (0x811c9dc5 ^ (seed >>> 0)) >>> 0
  for (const part of parts) {
    for (const character of `${part}\u0000`) {
      hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0
    }
  }
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x7feb352d) >>> 0
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x846ca68b) >>> 0
  hash ^= hash >>> 16
  return (hash >>> 0) / 0x100000000
}

function patchValue(x, z, seed, species, scale) {
  const gridX = x / scale
  const gridZ = z / scale
  const cellX = Math.floor(gridX)
  const cellZ = Math.floor(gridZ)
  const smoothX = (gridX - cellX) ** 2 * (3 - 2 * (gridX - cellX))
  const smoothZ = (gridZ - cellZ) ** 2 * (3 - 2 * (gridZ - cellZ))
  const corner = (xIndex, zIndex) => hashUnit(seed, species, 'patch', xIndex, zIndex)
  const top = corner(cellX, cellZ) * (1 - smoothX) + corner(cellX + 1, cellZ) * smoothX
  const bottom = corner(cellX, cellZ + 1) * (1 - smoothX)
    + corner(cellX + 1, cellZ + 1) * smoothX
  return top * (1 - smoothZ) + bottom * smoothZ
}

function getTerrainCellScale(manifest) {
  const bounds = manifest?.bounds
  const columns = manifest?.columns
  const rows = manifest?.rows
  if (!Array.isArray(bounds) || bounds.length !== 4 || !Number.isInteger(columns) || !Number.isInteger(rows)
      || columns < 2 || rows < 2) {
    return { cellWidth: 2, cellDepth: 2, cellArea: 4 }
  }
  const cellWidth = Math.max(0.25, (bounds[2] - bounds[0]) / (columns - 1))
  const cellDepth = Math.max(0.25, (bounds[3] - bounds[1]) / (rows - 1))
  return { cellWidth, cellDepth, cellArea: cellWidth * cellDepth }
}

function makeDirectionalFade(seed, nodeId) {
  const phase1 = 2 * Math.PI * hashUnit(seed, nodeId, 'fade-p1')
  const phase2 = 2 * Math.PI * hashUnit(seed, nodeId, 'fade-p2')
  const phase3 = 2 * Math.PI * hashUnit(seed, nodeId, 'fade-p3')
  const amp1 = 0.42 + 0.34 * hashUnit(seed, nodeId, 'fade-a1')
  const amp2 = 0.20 + 0.24 * hashUnit(seed, nodeId, 'fade-a2')
  const amp3 = 0.12 + 0.14 * hashUnit(seed, nodeId, 'fade-a3')
  const baseDecay = 2.6 + 1.1 * hashUnit(seed, nodeId, 'fade-base')
  return angle => {
    const modulation = amp1 * Math.cos(angle - phase1)
      + amp2 * Math.cos(2 * angle - phase2)
      + amp3 * Math.sin(3 * angle - phase3)
    return Math.min(7.2, Math.max(1.15, baseDecay * Math.exp(modulation)))
  }
}

export function getDiffusePreviewProfile(manifest, model) {
  const profile = previewProfiles[model]
  if (!profile) throw new Error(`Unknown diffuse preview model: ${model}`)
  const settings = manifest?.vegetationNodes?.species?.[profile.species]
  const radiusMeters = settings?.diffuseRadiusMeters ?? profile.radiusMeters
  const minimumSpacingMeters = settings?.diffuseMinimumSpacingMeters ?? profile.minimumSpacingMeters
  const spacingMeters = settings?.spacingMeters ?? profile.spacingMeters
  const occupancy = settings?.occupancy ?? profile.occupancy
  const { cellWidth, cellDepth, cellArea } = getTerrainCellScale(manifest)

  // Scale diffused plant count by how many terrain grid cells the node spans and its lattice sparsity.
  const patchArea = Math.PI * radiusMeters * radiusMeters
  const cellsInPatch = patchArea / cellArea
  const cellLinear = Math.sqrt(cellArea)
  const spacingRatio = cellLinear / Math.max(0.25, minimumSpacingMeters)
  const latticeSparsity = Math.min(1.4, Math.max(0.55, 18 / Math.max(4, spacingMeters)))
  const rawCount = Math.round(cellsInPatch * occupancy * (0.28 + 0.18 * spacingRatio) * latticeSparsity)
  const count = Math.max(4, Math.min(48, rawCount))

  return {
    ...profile,
    count,
    cellWidth,
    cellDepth,
    spacingMeters,
    occupancy,
    radiusMeters,
    minimumSpacingMeters,
  }
}

export function sampleDiffuseNodes({
  center, seed, species, count, radiusMeters, minimumSpacingMeters, bounds, surfaceY = null, weightAt = () => 1, nodeKey, attemptLimit = count * 600,
}) {
  if (typeof species !== 'string' || !Array.isArray(bounds) || bounds.length !== 4
      || !Number.isInteger(seed) || !Number.isInteger(count) || count < 0
      || ![center?.x, center?.z, radiusMeters, minimumSpacingMeters, ...bounds].every(Number.isFinite)
      || radiusMeters <= 0 || minimumSpacingMeters <= 0
      || bounds[0] > bounds[2] || bounds[1] > bounds[3]) {
    throw new Error('Diffuse node map settings are invalid.')
  }

  const nodeId = nodeKey ?? `${species}:${seed >>> 0}:${center.x.toFixed(3)}:${center.z.toFixed(3)}`
  const directionalDecay = makeDirectionalFade(seed, nodeId)
  const nodes = []
  for (let attempt = 0; attempt < Math.max(1, attemptLimit) && nodes.length < count; attempt++) {
    const angle = 2 * Math.PI * hashUnit(seed, nodeId, attempt, 'angle')
    // Bias radial draws toward center while preserving long anisotropic tails.
    const u = hashUnit(seed, nodeId, attempt, 'radius')
    const distance = radiusMeters * Math.pow(u, 0.72)
    const x = center.x + Math.cos(angle) * distance
    const z = center.z + Math.sin(angle) * distance
    if (x < bounds[0] || x > bounds[2] || z < bounds[1] || z > bounds[3]) continue

    const decayRate = directionalDecay(angle)
    const density = Math.exp(-decayRate * (distance / radiusMeters) ** 2)
    const localPatch = patchValue(x, z, seed, species, radiusMeters * 0.42)
    const acceptance = 0.06 + 0.94 * density * (0.52 + 0.48 * localPatch)
    if (hashUnit(seed, nodeId, attempt, 'accept') >= acceptance * weightAt(x, z)) continue
    if (nodes.some(node => Math.hypot(x - node.x, z - node.z) < minimumSpacingMeters)) continue
    const y = typeof surfaceY === 'function' ? surfaceY(x, z) : (center.y ?? 0)
    nodes.push({
      id: `${nodeId}:${attempt}`,
      x,
      y,
      z,
      angle,
      decayRate,
      density,
      variation: hashUnit(seed, nodeId, attempt, 'variation'),
      spreadSeed: (seed ^ Math.imul(attempt + 1, 0x9e3779b9)) >>> 0,
    })
  }
  return nodes
}

export function sampleFernLeafNodes({
  plantNode, allPlants = [], seed, baseHeight,
}) {
  const leafCount = 7 + Math.floor(hashUnit(seed, plantNode.id, 'leaf-count') * 6)
  const firstAngle = hashUnit(seed, plantNode.id, 'first-angle') * Math.PI * 2
  const rotationSign = hashUnit(seed, plantNode.id, 'rot-sign') < 0.5 ? -1 : 1
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const crownRadius = 0.24 + hashUnit(seed, plantNode.id, 'crown') * 0.14
  const leaves = []
  const neighbors = allPlants.filter(other => other.id !== plantNode.id)

  for (let index = 0; index < leafCount; index++) {
    const progress = leafCount > 1 ? index / (leafCount - 1) : 1
    // Outer bog-fern fronds spread low and wide; inner fronds stand slightly steeper.
    const rootRadius = crownRadius * (1 - progress * 0.88)
    let bestAngle = firstAngle + rotationSign * index * goldenAngle * 0.56
      + (hashUnit(seed, plantNode.id, index, 'ang-jitter') - 0.5) * 0.45
    const sizeScale = (0.76 + hashUnit(seed, plantNode.id, index, 'size') * 0.42) * (0.86 + plantNode.density * 0.20)
    const inclination = Math.min(0.86, Math.max(0.08,
      0.11 + progress * 0.56 + (hashUnit(seed, plantNode.id, index, 'inc') - 0.5) * 0.12))
    const length = baseHeight * (0.72 + hashUnit(seed, plantNode.id, index, 'len') * 0.34) * sizeScale
    const reach = length * Math.cos(inclination)

    // Pick candidate angle around the natural spiral that minimizes overlap with neighbor crowns & sibling leaves.
    let lowestPenalty = Infinity
    for (let candidate = 0; candidate < 5; candidate++) {
      const testAngle = bestAngle + (candidate === 0 ? 0 : (candidate % 2 === 1 ? 1 : -1) * Math.ceil(candidate / 2) * 0.28)
      const tipX = plantNode.x + Math.cos(testAngle) * reach
      const tipZ = plantNode.z + Math.sin(testAngle) * reach
      let penalty = candidate * 0.08
      for (const neighbor of neighbors) {
        const distToCrown = Math.hypot(tipX - neighbor.x, tipZ - neighbor.z)
        if (distToCrown < 0.52) penalty += (0.52 - distToCrown) * 3.0
      }
      for (const sibling of leaves) {
        const angDiff = Math.abs(Math.atan2(Math.sin(testAngle - sibling.angle), Math.cos(testAngle - sibling.angle)))
        if (angDiff < 0.34 && Math.abs(sibling.progress - progress) < 0.45) {
          penalty += (0.34 - angDiff) * 2.2
        }
      }
      if (penalty < lowestPenalty) {
        lowestPenalty = penalty
        bestAngle = testAngle
      }
    }

    const rx = Math.cos(bestAngle) * rootRadius + (hashUnit(seed, plantNode.id, index, 'rx') - 0.5) * 0.03
    const rz = Math.sin(bestAngle) * rootRadius + (hashUnit(seed, plantNode.id, index, 'rz') - 0.5) * 0.03
    leaves.push({
      id: `${plantNode.id}:leaf:${index}`,
      progress,
      root: [rx, rz],
      angle: bestAngle,
      inclination,
      scale: sizeScale,
      length,
      widthScale: 0.82 + hashUnit(seed, plantNode.id, index, 'w') * 0.42,
      arch: 0.03 + hashUnit(seed, plantNode.id, index, 'arch') * 0.06,
      tipDroop: 0.06 + hashUnit(seed, plantNode.id, index, 'droop') * 0.09,
      sideBend: (hashUnit(seed, plantNode.id, index, 'bend') - 0.5) * 0.16,
      tintBias: hashUnit(seed, plantNode.id, index, 'tint'),
    })
  }
  return leaves
}

