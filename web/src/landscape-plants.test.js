import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, MeshStandardMaterial, Vector3 } from 'three'
import { chooseBirchPattern } from './procedural-birch-pilot.js'
import { createLandscapePlants } from './landscape-plants.js'
import { applyDistanceHaze } from './distance-haze.js'

test('each procedural species keeps its shape and reduces triangle counts across landscape detail levels', t => {
  const context = new Proxy({}, {
    get: (_, name) => name === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {},
  })
  const originalDocument = globalThis.document
  globalThis.document = { createElement: () => ({ getContext: () => context }) }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  const plants = createLandscapePlants(2028)
  t.after(() => Object.values(plants).forEach(plant => plant.dispose()))
  assert.deepEqual(Object.keys(plants), ['pine', 'birch', 'fern', 'flowers'])
  assert.deepEqual(Object.keys(plants.birch.variants), ['A', 'B', 'C'])
  assert.deepEqual([0.1, 0.5, 0.9].map(chooseBirchPattern), ['A', 'B', 'C'])
  const variants = Object.entries(plants).flatMap(([species, plant]) =>
    Object.entries(plant.variants).map(([pattern, variant]) => [species + ':' + pattern, variant]))
  for (const [species, { levels, heightScale }] of variants) {
    assert.ok(heightScale > 0 && Number.isFinite(heightScale))
    const sizes = []
    const triangles = []
    for (const { meshes } of Object.values(levels)) {
      const bounds = new Box3()
      let count = 0
      for (const { geometry, material } of meshes) {
        assert.ok(geometry.index.count > 0)
        assert.ok(geometry.hasAttribute('windWeight'))
        assert.ok(material.vertexColors)
        geometry.computeBoundingBox()
        bounds.union(geometry.boundingBox)
        count += geometry.index.count / 3
      }
      sizes.push(bounds.getSize(new Vector3()))
      triangles.push(count)
    }
    assert.ok(triangles[0] > triangles[1] && triangles[1] > triangles[2], species + ': ' + triangles)
    for (const size of sizes.slice(1)) {
      assert.ok(Math.abs(size.y / sizes[0].y - 1) < 0.12, species + ' height')
      assert.ok(size.x / sizes[0].x >= 0.60 && size.z / sizes[0].z >= 0.60, species + ' crown width')
    }
  }
})

test('distance haze uses an eye-relative Euclidean range across instanced and ordinary geometry', () => {
  const material = new MeshStandardMaterial()
  const enabled = { value: 1 }
  applyDistanceHaze(material, enabled, 0.14)
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <tonemapping_fragment>' }
  material.onBeforeCompile(shader)
  assert.equal(shader.uniforms.distanceHazeEnabled, enabled)
  assert.match(shader.vertexShader, /hazeViewPosition = mvPosition.xyz/)
  assert.match(shader.fragmentShader, /length\(hazeViewPosition\)/)
  assert.match(shader.fragmentShader, /smoothstep\(500\.0, 1500\.0, hazeDistance\)/)
  material.dispose()
})


