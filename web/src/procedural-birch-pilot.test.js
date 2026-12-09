import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { buildPilotBirchGeometry, pilotBirchHeight } from './procedural-birch-pilot.js'

test('the seeded birch pilot has finite, repeatable trunk and leaf geometry at tree scale', () => {
  const first = buildPilotBirchGeometry(2028)
  const second = buildPilotBirchGeometry(2028)
  try {
    for (const key of ['wood', 'foliage']) {
      const geometry = first[key]
      const vertices = geometry.attributes.position
      assert.deepEqual(vertices.array, second[key].attributes.position.array)
      assert.ok(vertices.array.every(Number.isFinite))
      assert.ok(geometry.attributes.normal.array.every(Number.isFinite))
      assert.ok(geometry.index.array.every(i => i >= 0 && i < vertices.count))
    }
    first.wood.computeBoundingBox()
    first.foliage.computeBoundingBox()
    const crown = first.foliage.boundingBox.getSize(new Vector3())
    const height = first.wood.boundingBox.getSize(new Vector3()).y
    assert.ok(Math.abs(height - pilotBirchHeight) < 0.5)
    assert.ok(first.foliage.boundingBox.min.y > height * 0.30)
    assert.ok(Math.max(crown.x, crown.z) < height * 0.83)
  } finally {
    for (const tree of [first, second]) for (const geometry of [tree.wood, tree.foliage]) geometry.dispose()
  }
})

