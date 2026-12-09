import assert from 'node:assert/strict'
import test from 'node:test'
import { makeWaterDistance } from './water-proximity.js'
import { compilePage, habitatWeight, projectedPlant, vegetationTier } from './vegetation-placement.js'

test('vegetation favors its habitat, permits overlap, and excludes water and steep ground', () => {
  for (const [species, preferred, alternate] of [
    ['pine', 1, 2], ['birch', 2, 1], ['fern', 2, 3], ['grass', 4, 2], ['flowers', 4, 3],
  ]) {
    assert.ok(habitatWeight(species, preferred, 0.1) > habitatWeight(species, alternate, 0.1))
    assert.ok(habitatWeight(species, alternate, 0.1) > 0)
    assert.equal(habitatWeight(species, preferred, 1), 0)
    assert.equal(habitatWeight(species, 6, 0), 0)
  }
})

test('tile candidates expand repeatably, keep mixed forest, and honor water and authored clearances', () => {
  const bounds = [708542, 4712780, 710542, 4714780]
  const root = { id: 'pine:0:0:0', x: 709556, z: 4713786 }
  assert.deepEqual(projectedPlant(bounds, root), { x: 14, z: -6 })
  const terrain = { width: 2000, depth: 2000, manifest: { bounds },
    habitatAt: (x, z) => x >= 21 && z < 8 ? 6 : 1, sourceSlope: () => 0.06 }
  const metadata = { seed: 2028 }
  const data = { species: { pine: Array.from({ length: 18 }, (_, i) => ({
    id: 'pine:' + i, x: root.x + i, z: root.z - i,
  })) } }
  const area = { x0: 0, x1: 80, z0: -32, z1: 64 }
  const exclusions = [{ x: 14, z: -6, radius: 5 }]
  const sample = () => compilePage(terrain, metadata, data, area, exclusions)
  const points = sample()
  assert.deepEqual(points, sample())
  assert.ok(points.some(p => p.species === 'pine'))
  assert.ok(points.some(p => p.species === 'birch'))
  assert.ok(points.some(p => p.species === 'fern'))
  assert.ok(points.some(p => p.species === 'grass'))
  assert.ok(points.every(({ x, z }) => terrain.habitatAt(x, z) !== 6 && Math.hypot(14 - x, -6 - z) >= 5))
})

test('detail decreases with distance and from elevated flyover views', () => {
  assert.deepEqual([0, 230, 600].map(d => vegetationTier(d, 2)), [2, 1, 0])
  assert.equal(vegetationTier(0, 100), 1)
})


test('shoreline patches follow buffered water and streams while woodland adds canopy and ferns', () => {
  const terrain = { width: 100, depth: 100, manifest: { bounds: [0, 0, 100, 100] },
    habitatAt: (x, z) => z < -24 ? 6 : x < 0 ? 1 : 2,
    sourceSlope: () => 0.01,
    waterDistance: makeWaterDistance({ width: 100, depth: 100, isWater: (_, z) => z < -24,
      waterways: [[[20, -6], [20, 44]]] }),
  }
  assert.equal(terrain.waterDistance(20, 16), 0)
  assert.ok(terrain.waterDistance(-28, 42) > 22)
  const points = compilePage(terrain, { seed: 2028 }, { species: {} },
    { x0: -50, x1: 50, z0: -50, z1: 50 }, [])
  const flowers = points.filter(p => p.species === 'flowers')
  assert.ok(flowers.length > 10)
  assert.ok(flowers.every(p => terrain.waterDistance(p.x, p.z) >= 4 && terrain.waterDistance(p.x, p.z) <= 22))
  assert.ok(points.some(p => p.species === 'fern'))
  assert.ok(points.some(p => p.species === 'pine') && points.some(p => p.species === 'birch'))
  assert.ok(points.every(p => terrain.habitatAt(p.x, p.z) !== 6 && terrain.waterDistance(p.x, p.z) > 0))
})

test('scouting coordinates project the center sightline onto rendered ground', async () => {
  const { findGroundPoint, formatMapPoint } = await import('./scouting-coordinates.js')
  const terrain = { width: 200, depth: 200, renderedGround: () => 0 }
  const hit = findGroundPoint(terrain, { x: 5, y: 20, z: -8 }, { x: 0.6, y: -0.8, z: 0 })
  assert.equal(formatMapPoint(hit), 'X 20 · Z -8')
  assert.equal(findGroundPoint(terrain, { x: 0, y: 20, z: 0 }, { x: 1, y: 0, z: 0 }), null)
})
