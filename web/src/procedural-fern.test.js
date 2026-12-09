import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createFern } from './procedural-fern.js'

const originalDocument = globalThis.document
if (!globalThis.document) {
  globalThis.document = {
    createElement() {
      const context = {
        createLinearGradient() { return { addColorStop() {} } },
        fillRect() {},
        beginPath() {},
        moveTo() {},
        quadraticCurveTo() {},
        stroke() {},
      }
      return { width: 0, height: 0, getContext() { return context } }
    },
  }
}

after(() => {
  if (originalDocument) globalThis.document = originalDocument
  else delete globalThis.document
})

test('fern roots progress inward while outer fronds stay lower than inner fronds', () => {
  for (const seed of [...Array(12).keys(), 2028, 0xffffffff]) {
    const fern = createFern(seed)
    const layout = fern.frondLayout
    const rootRadii = layout.map(({ root }) => Math.hypot(...root))
    assert.ok(layout.length >= 7 && layout.length <= 11)
    assert.ok(rootRadii[0] > rootRadii[rootRadii.length - 1])
    assert.ok(Math.max(...rootRadii) - Math.min(...rootRadii) > 0.12)
    assert.ok(layout[layout.length - 1].inclination > layout[0].inclination)
    assert.ok(new Set(layout.map(({ angle }) => angle.toFixed(2))).size >= 6)
    fern.dispose()
  }
})

test('fern placement stays deterministic across leaflet detail modes with size variation', () => {
  const primary = createFern(2028, 'primary')
  const secondary = createFern(2028, 'secondary')
  const repeated = createFern(2028, 'primary')
  const sizes = primary.frondLayout.map(({ scale }) => scale)
  assert.deepEqual(primary.frondLayout, secondary.frondLayout)
  assert.deepEqual(primary.frondLayout, repeated.frondLayout)
  assert.ok(Math.max(...sizes) - Math.min(...sizes) > 0.02)
  primary.dispose()
  secondary.dispose()
  repeated.dispose()
})
