import {
  BufferGeometry, CanvasTexture, Color, CubicBezierCurve3, DoubleSide, Float32BufferAttribute,
  Group, Mesh, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three'

export const pilotBirchHeight = 11.6
export const birchPatterns = ['A', 'B', 'C']
export const chooseBirchPattern = unit => birchPatterns[Math.min(birchPatterns.length - 1, Math.floor(unit * birchPatterns.length))]
const birchDetail = {
  near: { trunk: [15, 34], branch: [8, 11], twig: [5, 5], rows: 8, leafStride: 1 },
  mid: { trunk: [10, 18], branch: [5, 6], twig: [3, 3], rows: 3, leafStride: 2 },
  far: { trunk: [6, 11], branch: [4, 3], twig: [3, 2], rows: 2, leafStride: 5 },
}
const up = new Vector3(0, 1, 0)
const goldenAngle = Math.PI * (3 - Math.sqrt(5))

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function batch() {
  return { positions: [], uv: [], colors: [], indices: [] }
}

function vertex(batch, p, u, v, tint) {
  batch.positions.push(p.x, p.y, p.z)
  batch.uv.push(u, v)
  batch.colors.push(tint.r, tint.g, tint.b)
  return batch.positions.length / 3 - 1
}

function meshGeometry(batch) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(batch.positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(batch.uv, 2))
  geometry.setAttribute('color', new Float32BufferAttribute(batch.colors, 3))
  const weights = []
  for (let i = 1; i < batch.positions.length; i += 3) {
    const t = Math.max(0, Math.min(1, (batch.positions[i] - 2) / 9.6))
    weights.push(t * t * (3 - 2 * t))
  }
  geometry.setAttribute('windWeight', new Float32BufferAttribute(weights, 1))
  geometry.setIndex(batch.indices)
  geometry.computeVertexNormals()
  return geometry
}

function barkTexture(seed) {
  const random = randomSource(seed)
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e3dbcb'
  ctx.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 2900; i++) {
    ctx.fillStyle = i % 3 === 0 ? '#f1e8da' : 'rgba(104,86,69,0.10)'
    ctx.fillRect(random() * 512, random() * 512, 1 + random() * 10, 0.6 + random() * 1.7)
  }
  for (let i = 0; i < 150; i++) {
    const x = random() * 512
    const y = random() * 512
    ctx.fillStyle = i % 3 ? 'rgba(62,49,44,0.72)' : 'rgba(88,69,49,0.47)'
    ctx.fillRect(x, y, 3 + random() ** 2 * 32, 0.7 + random() ** 2 * 3)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.anisotropy = 4
  return texture
}

export function buildPilotBirchGeometry(seed = 2028, { lod = 'near', pattern = 'B', maturity = 0.55 } = {}) {
  const detail = birchDetail[lod]
  if (!detail || !birchPatterns.includes(pattern)) throw new Error('Invalid birch growth form or detail level.')
  const caliper = 0.80 + 0.42 * Math.max(0, Math.min(1, maturity))
  const random = randomSource(seed)
  const wood = batch()
  const foliage = batch()
  const offWhite = new Color('#fffcf6')
  const warmWood = new Color('#84664d')
  const green = ['#69884a', '#829b50', '#99ac5d', '#a6b863'].map(hex => new Color(hex))
  const angle = random() * Math.PI * 2
  const lean = new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(0.6)
  const trunk = new CubicBezierCurve3(new Vector3(0, -0.09, 0), new Vector3(0, 3.4, 0),
    new Vector3(-0.16, 8.1, 0.13), lean.clone().setY(pilotBirchHeight))
  const trunkRadius = t => 0.174 * caliper * ((1 - t) ** 0.82 + 0.02 + 0.35 * Math.exp(-t * 35))

  let leafClusterIndex = 0
  function tube(curve, radiusAt, sides, rings, age) {
    const offset = wood.positions.length / 3
    const frames = curve.computeFrenetFrames(rings, false)
    const tint = offWhite.clone().lerp(warmWood, age)
    for (let row = 0; row <= rings; row++) {
      const t = row / rings
      const center = curve.getPointAt(t)
      const radius = radiusAt(t)
      for (let side = 0; side <= sides; side++) {
        const a = side / sides * Math.PI * 2
        vertex(wood, center.clone().addScaledVector(frames.normals[row], radius * Math.cos(a))
          .addScaledVector(frames.binormals[row], radius * Math.sin(a)),
        side / sides, t * curve.getLength() / 2.1, tint)
        if (row < rings && side < sides) {
          const k = offset + row * (sides + 1) + side
          wood.indices.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1)
        }
      }
    }
    for (const row of [0, rings]) {
      const center = vertex(wood, curve.getPointAt(row / rings), 0.5, 0.5, tint)
      const start = offset + row * (sides + 1)
      for (let i = 0; i < sides; i++) {
        if (row === 0) wood.indices.push(center, start + i + 1, start + i)
        else wood.indices.push(center, start + i, start + i + 1)
      }
    }
  }

  function leaves(curve) {
    const cluster = leafClusterIndex++
    const count = 6 + Math.floor(random() * 5)
    for (let i = 0; i < count; i++) {
      const t = 0.19 + 0.79 * (i + 0.4) / count
      const base = curve.getPointAt(t)
      const tangent = curve.getTangentAt(t)
      const side = new Vector3().crossVectors(tangent, up)
      if (side.lengthSq() < 0.01) side.set(1, 0, 0)
      else side.normalize()
      const direction = tangent.multiplyScalar(0.36).addScaledVector(side, i % 2 ? -0.9 : 0.9)
      direction.y -= random() * 0.5
      direction.normalize()
      const across = new Vector3().crossVectors(direction, up).normalize()
      const length = (0.10 + random() * 0.09) * (lod === 'mid' ? 1.22 : 1)
      base.addScaledVector(direction, 0.024)
      const tint = green[Math.floor(random() * green.length)]
      if (lod === 'far') {
        if (i !== 3 || cluster % 2 !== 0) continue
        // One crossed terminal spray replaces individual leaves at landscape distance.
        const center = curve.getPointAt(0.64)
        for (const side of [across, direction]) {
          const node = vertex(foliage, center.clone().addScaledVector(side, -0.24), 0, 0.5, tint)
          vertex(foliage, center.clone().addScaledVector(up, 0.14), 0.5, 1, tint)
          vertex(foliage, center.clone().addScaledVector(side, 0.24), 1, 0.5, tint)
          vertex(foliage, center.clone().addScaledVector(up, -0.12), 0.5, 0, tint)
          foliage.indices.push(node, node + 1, node + 2, node, node + 2, node + 3)
        }
        continue
      }
      if (i % detail.leafStride) continue
      const start = foliage.positions.length / 3
      const rows = detail.rows
      for (let row = 0; row <= rows; row++) {
        const f = row / rows
        const width = length * 0.35 * Math.sin(Math.PI * f) ** 0.75 * (1.15 - f * 0.36) * (row % 2 ? 0.83 : 1)
        const mid = base.clone().addScaledVector(direction, f * length)
        const edge = mid.clone().addScaledVector(up, -0.015 * Math.sin(Math.PI * f))
        vertex(foliage, edge.clone().addScaledVector(across, -width), 0, f, tint)
        vertex(foliage, mid, 0.5, f, tint)
        vertex(foliage, edge.clone().addScaledVector(across, width), 1, f, tint)
        if (row < rows) {
          const k = start + row * 3
          foliage.indices.push(k,k+3,k+1,k+1,k+3,k+4,k+1,k+4,k+2,k+2,k+4,k+5)
        }
      }
    }
  }

  function branch(attachment, direction, length, radius, depth, leadership = false) {
    const start = attachment.clone().addScaledVector(direction, -radius * 1.2)
    const tip = attachment.clone().addScaledVector(direction, length)
    const endBias = leadership ? 0.23 : depth > 1 ? 0.10 : -0.13
    const curve = new CubicBezierCurve3(start, attachment.clone().addScaledVector(direction, length * 0.29),
      attachment.clone().addScaledVector(direction, length * 0.71).addScaledVector(up, length * 0.12),
      tip.addScaledVector(up, length * endBias))
    const taper = t => Math.max(0.0008, radius * (1 - t) ** 0.93)
    if (lod !== 'far' || depth >= 2 || radius >= 0.023) {
      const [sides, rings] = depth > 1 ? detail.branch : detail.twig
      tube(curve, taper, sides, rings, leadership ? 0.02 : depth === 0 ? 0.92 : depth === 1 ? 0.67 : 0.31)
    }
    if (depth === 0) { leaves(curve); return }
    const count = leadership ? 8 : depth === 1 ? 4 : 5
    for (let i = 0; i < count; i++) {
      const t = 0.27 + 0.65 * (i + 0.30 * random()) / count
      const a = angle + i * goldenAngle + random() * 0.78
      const spread = new Vector3(Math.cos(a), 0.18 + random() * 0.28, Math.sin(a))
      const heading = curve.getTangentAt(t).multiplyScalar(0.47).add(spread).normalize()
      branch(curve.getPointAt(t), heading, length * (leadership ? 0.32 : 0.50) * (1 - t * 0.45),
        taper(t) * (0.49 - random() * 0.10), depth - 1)
    }
  }

  tube(trunk, trunkRadius, ...detail.trunk, 0)
  // The primary axis never breaks. The smaller leader starts inside it below the fork.
  const fork = 0.37
  const leaderDirection = new Vector3(Math.cos(angle) * 0.36, 0.93, Math.sin(angle) * 0.36).normalize()
  if (pattern === 'B') branch(trunk.getPointAt(fork), leaderDirection, 5.8, trunkRadius(fork) * 0.67, 3, true)
  if (pattern === 'C') {
    for (let i = 0; i < 2; i++) {
      const t = 0.43 + i * 0.17
      const a = angle + i * 2.26
      const heading = new Vector3(Math.cos(a) * 0.65, 0.76, Math.sin(a) * 0.65).normalize()
      branch(trunk.getPointAt(t), heading, 4.0 - i * 0.65, trunkRadius(t) * 0.57, 2)
    }
  }
  for (let i = 0; i < 15; i++) {
    const t = 0.37 + i * 0.039
    const a = angle + goldenAngle * i + (random() - 0.5) * 0.35
    const heading = new Vector3(Math.cos(a), 0.37 + t * 0.29, Math.sin(a)).normalize()
    const crownProgress = (t - 0.37) / 0.63
    const crownWidth = (1 - crownProgress) ** 0.80 * (0.74 + 0.26 * Math.sin(Math.PI * crownProgress))
    const length = (0.18 + 3.15 * crownWidth) * (0.83 + random() * 0.33)
    branch(trunk.getPointAt(t), heading, length, trunkRadius(t) * (0.29 + random() * 0.12), i < 12 ? 2 : 1)
  }
  return {
    wood: meshGeometry(wood), foliage: meshGeometry(foliage),
    trunkAt(y) {
      let low = 0
      let high = 1
      for (let i = 0; i < 16; i++) {
        const middle = (low + high) / 2
        if (trunk.getPointAt(middle).y < y) low = middle
        else high = middle
      }
      const t = (low + high) / 2
      return { center: trunk.getPointAt(t), radius: trunkRadius(t) }
    },
  }
}

export function createPilotBirch(seed = 2028, options) {
  const { wood, foliage, trunkAt } = buildPilotBirchGeometry(seed, options)
  const bark = barkTexture(seed)
  const trunk = new MeshStandardMaterial({ map: bark, vertexColors: true, roughness: 0.97 })
  const leaves = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.88 })
  const windTime = { value: 0 }
  for (const material of [trunk, leaves]) {
    material.onBeforeCompile = shader => {
      shader.uniforms.birchPilotTime = windTime
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float windWeight;\nuniform float birchPilotTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
float crownSway = windWeight;
transformed.x += 0.14 * crownSway * sin(birchPilotTime * 1.12 + position.z * 0.45);
transformed.z += 0.08 * crownSway * cos(birchPilotTime * 0.81 + position.x * 0.48);`)
    }
  }
  const object = new Group()
  object.add(new Mesh(wood, trunk), new Mesh(foliage, leaves))
  return { object, windTime, trunkAt, dispose() { wood.dispose(); foliage.dispose(); bark.dispose(); trunk.dispose(); leaves.dispose() } }
}



