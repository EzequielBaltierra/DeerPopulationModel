import assert from 'node:assert/strict'
import test from 'node:test'
import { PerspectiveCamera } from 'three'
import { makeDeerSightline, planDeerCrossing } from './deer-crossing.js'

test('station deer crossings enter from outside the full-body camera frustum on dry terrain', () => {
  const camera = new PerspectiveCamera(38, 16 / 9, 0.1, 1000)
  camera.position.set(0, 2, 0)
  camera.lookAt(0, 1.8, -30)
  camera.updateMatrixWorld()
  const terrain = { width: 200, depth: 200, isWater: () => false, renderedGround: () => 0 }
  const sightline = makeDeerSightline()
  const route = planDeerCrossing(camera, terrain, sightline, () => 0.5)
  assert.ok(route)
  assert.deepEqual(route.map(p => sightline.visible(p.x, p.y, p.z)), [false, true, false])
  assert.ok(route.every(p => Math.hypot(p.x, p.y - 2, p.z) >= 10 && Math.hypot(p.x, p.y - 2, p.z) <= 50))
  assert.equal(planDeerCrossing(camera, { ...terrain, isWater: () => true }, sightline, () => 0.5), null)
})

test('the spawn search follows changes in station viewing direction', () => {
  const terrain = { width: 200, depth: 200, isWater: () => false, renderedGround: () => 0 }
  const camera = new PerspectiveCamera(38, 1, 0.1, 1000)
  camera.position.set(0, 2, 0)
  camera.lookAt(30, 1, 0)
  camera.updateMatrixWorld()
  const sightline = makeDeerSightline()
  const route = planDeerCrossing(camera, terrain, sightline, () => 0.5)
  assert.ok(route.every(p => p.x > 0))
  assert.deepEqual(route.map(p => sightline.visible(p.x, p.y, p.z)), [false, true, false])
})
