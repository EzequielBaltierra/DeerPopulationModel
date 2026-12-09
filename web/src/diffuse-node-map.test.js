import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDiffusePreviewProfile, sampleDiffuseNodes, sampleFernLeafNodes } from './diffuse-node-map.js'

const bounds = [-20, -20, 20, 20]

function sample(species, seed = 2028) {
  const model = species === 'flowers' ? 'meadowsweet' : 'fern'
  const profile = getDiffusePreviewProfile(null, model)
  return sampleDiffuseNodes({
    center: { x: 0, z: 0 },
    seed,
    species,
    count: profile.count,
    radiusMeters: profile.radiusMeters,
    minimumSpacingMeters: profile.minimumSpacingMeters,
    bounds,
    surfaceY: (x, z) => 10 + x * 0.1 - z * 0.05,
  })
}

test('fern and flower diffuse maps are deterministic, terrain-linked, and cluster near center', () => {
  for (const species of ['fern', 'flowers']) {
    const first = sample(species)
    const model = species === 'flowers' ? 'meadowsweet' : 'fern'
    const profile = getDiffusePreviewProfile(null, model)
    assert.deepEqual(first, sample(species))
    assert.equal(first.length, profile.count)
    for (let index = 0; index < first.length; index++) {
      const node = first[index]
      assert.ok(Math.hypot(node.x, node.z) <= profile.radiusMeters)
      assert.ok(Math.abs(node.y - (10 + node.x * 0.1 - node.z * 0.05)) < 1e-9)
      assert.ok(node.x >= bounds[0] && node.x <= bounds[2])
      assert.ok(node.z >= bounds[1] && node.z <= bounds[3])
      for (const other of first.slice(index + 1)) {
        assert.ok(Math.hypot(node.x - other.x, node.z - other.z)
          >= profile.minimumSpacingMeters)
      }
    }
    const meanRadius = first.reduce((sum, node) => sum + Math.hypot(node.x, node.z), 0) / first.length
    assert.ok(meanRadius < profile.radiusMeters * 0.72)
    const decayRates = first.map(node => node.decayRate)
    assert.ok(Math.max(...decayRates) - Math.min(...decayRates) > 0.5)
  }
})

test('diffuse maps scale counts with terrain grid cells and keep edge samples inside bounds', () => {
  const fineManifest = {
    bounds: [0, 0, 1000, 1000],
    columns: 1001,
    rows: 1001,
    vegetationNodes: {
      species: { flowers: { diffuseRadiusMeters: 6, diffuseMinimumSpacingMeters: 0.6, spacingMeters: 18, occupancy: 0.68 } },
    },
  }
  const coarseManifest = {
    ...fineManifest,
    columns: 201,
    rows: 201,
  }
  const fineProfile = getDiffusePreviewProfile(fineManifest, 'meadowsweet')
  const coarseProfile = getDiffusePreviewProfile(coarseManifest, 'meadowsweet')
  assert.ok(fineProfile.count > coarseProfile.count)

  const profile = getDiffusePreviewProfile({
    vegetationNodes: {
      species: { flowers: { diffuseRadiusMeters: 2, diffuseMinimumSpacingMeters: 0.4 } },
    },
  }, 'meadowsweet')
  assert.equal(profile.radiusMeters, 2)
  assert.equal(profile.minimumSpacingMeters, 0.4)
  const nodes = sampleDiffuseNodes({
    center: { x: 0.2, z: 0.2 },
    seed: 1,
    species: 'flowers',
    count: 12,
    radiusMeters: profile.radiusMeters,
    minimumSpacingMeters: profile.minimumSpacingMeters,
    bounds: [0, 0, 10, 10],
  })
  assert.ok(nodes.length > 0)
  assert.ok(nodes.every(node => node.x >= 0 && node.z >= 0 && node.x <= 10 && node.z <= 10))
})

test('fern leaf diffuse maps produce outward-flat bog fern fronds that avoid neighbor crowns', () => {
  const plants = sample('fern', 2028)
  const leaves = sampleFernLeafNodes({ plantNode: plants[0], allPlants: plants, seed: 2028, baseHeight: 1.2 })
  assert.ok(leaves.length >= 7 && leaves.length <= 12)
  assert.ok(leaves[leaves.length - 1].inclination > leaves[0].inclination)
  assert.ok(leaves[0].inclination < 0.35)
})
