import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group,
  MathUtils, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector3,
} from 'three'

const up = new Vector3(0, 1, 0)
const tau = 2 * Math.PI
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
const birchDetail = {
  near: { trunkSides: 12, trunkRows: 20, largestBranch: 0, leafRows: 9, leafStride: 1 },
  mid: { trunkSides: 7, trunkRows: 12, largestBranch: 0.027, leafRows: 4, leafStride: 2 },
  far: { trunkSides: 5, trunkRows: 7, largestBranch: 0.075, leafRows: 3, leafStride: 5 },
}

function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0
    let n = Math.imul(seed ^ seed >>> 15, seed | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return ((n ^ n >>> 14) >>> 0) / 4294967296
  }
}

export function birchHeight(seed) {
  return 11.8 + randomFrom(seed)() * 1.8
}

function batch() {
  return { positions: [], uv: [], color: [], wind: [], indices: [] }
}

function vertex(out, point, u, v, color, weight) {
  out.positions.push(point.x, point.y, point.z)
  out.uv.push(u, v)
  out.color.push(color.r, color.g, color.b)
  out.wind.push(weight)
}

function geometry(data) {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute(data.positions, 3))
  mesh.setAttribute('uv', new Float32BufferAttribute(data.uv, 2))
  mesh.setAttribute('color', new Float32BufferAttribute(data.color, 3))
  mesh.setAttribute('windWeight', new Float32BufferAttribute(data.wind, 1))
  mesh.setIndex(data.indices)
  mesh.computeVertexNormals()
  return mesh
}

function tube(out, curve, radius, sides, sections, color, wind = 0) {
  const base = out.positions.length / 3
  for (let row = 0; row <= sections; row++) {
    const t = row / sections
    const center = curve(t)
    const tangent = curve(Math.min(1, t + 0.01)).sub(curve(Math.max(0, t - 0.01))).normalize()
    const right = new Vector3().crossVectors(Math.abs(tangent.y) > 0.9 ? new Vector3(1, 0, 0) : up, tangent).normalize()
    const second = new Vector3().crossVectors(tangent, right)
    for (let side = 0; side <= sides; side++) {
      const angle = side / sides * tau
      const ring = radius(t) * (1 + 0.045 * Math.cos(angle * 4 + t * 9))
      const point = center.clone().addScaledVector(right, Math.cos(angle) * ring)
        .addScaledVector(second, Math.sin(angle) * ring)
      vertex(out, point, side / sides, t, color, wind * t)
      if (row < sections && side < sides) {
        const a = base + row * (sides + 1) + side
        const b = a + sides + 1
        out.indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
}

function leaf(out, from, to, width, color, weight, roll, sections) {
  const axis = to.clone().sub(from)
  const length = axis.length()
  axis.normalize()
  const hint = new Vector3(Math.cos(roll), 0.35, Math.sin(roll))
  const side = new Vector3().crossVectors(axis, hint).normalize()
  const normal = new Vector3().crossVectors(side, axis).normalize()
  const base = out.positions.length / 3
  for (let row = 0; row <= sections; row++) {
    const t = row / sections
    const center = from.clone().addScaledVector(axis, length * t)
      .addScaledVector(normal, Math.sin(Math.PI * t) * width * 0.12)
    // Birch leaves are widest below the midpoint and have an extended pointed tip.
    const outline = t < 0.36 ? Math.sin(t / 0.36 * Math.PI / 2) : Math.pow((1 - t) / 0.64, 1.12)
    const serration = sections > 5 && row % 2 === 1 ? 0.83 : 1
    const halfWidth = width * outline * serration
    for (let edge = 0; edge <= 1; edge++) {
      const sign = edge === 0 ? -1 : 1
      const point = center.clone().addScaledVector(side, halfWidth * sign)
      vertex(out, point, edge, t, color, weight)
    }
    if (row < sections) {
      const a = base + row * 2
      const b = a + 2
      out.indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
}

function barkTexture(rand, close) {
  const canvas = document.createElement('canvas')
  const resolution = close ? 2 : 1
  const width = 256
  const height = 512
  canvas.width = width * resolution
  canvas.height = height * resolution
  const ctx = canvas.getContext('2d')
  ctx.scale(resolution, resolution)
  ctx.fillStyle = '#eeeadd'
  ctx.fillRect(0, 0, width, height)

  for (let i = 0; i < 58; i++) {
    const x = rand() * width
    const y = rand() * height
    ctx.fillStyle = rand() > 0.48 ? 'rgba(255,255,255,0.23)' : 'rgba(120,116,103,0.10)'
    ctx.beginPath()
    ctx.ellipse(x, y, 4 + rand() * 18, 12 + rand() * 48, (rand() - 0.5) * 0.22, 0, tau)
    ctx.fill()
  }

  for (let i = 0; i < 260; i++) {
    const x = rand() * width
    const y = rand() * height
    const length = 7 + rand() * 42
    ctx.strokeStyle = rand() > 0.42 ? 'rgba(55,58,53,0.82)' : 'rgba(255,255,248,0.92)'
    ctx.lineWidth = 1 + rand() * 1.8
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + length * 0.5, y + (rand() - 0.5) * 2, x + length, y + (rand() - 0.5) * 3)
    ctx.stroke()
  }

  if (close) {
    for (let i = 0; i < 2800; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(75,65,57,0.12)' : 'rgba(255,253,241,0.32)'
      ctx.fillRect(rand() * width, rand() * height, 0.4 + rand() * 1.8, 0.35 + rand() * 0.65)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function leafTexture(seed) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  const rand = randomFrom(seed)
  ctx.fillStyle = '#789d48'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.beginPath()
  ctx.moveTo(64, 4)
  ctx.bezierCurveTo(43, 35, 10, 83, 15, 143)
  ctx.bezierCurveTo(19, 190, 48, 233, 64, 252)
  ctx.bezierCurveTo(80, 233, 109, 190, 113, 143)
  ctx.bezierCurveTo(118, 83, 85, 35, 64, 4)
  ctx.closePath()
  const fill = ctx.createLinearGradient(22, 0, 108, 0)
  fill.addColorStop(0, '#6d913c')
  fill.addColorStop(0.48, '#b7d66c')
  fill.addColorStop(1, '#709642')
  ctx.fillStyle = fill
  ctx.fill()
  ctx.save()
  ctx.clip()
  ctx.strokeStyle = 'rgba(226,237,165,0.78)'
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.moveTo(64, 247)
  ctx.quadraticCurveTo(59, 129, 64, 9)
  ctx.stroke()
  for (let i = 0; i < 11; i++) {
    const y = 42 + i * 17
    const spread = 9 + Math.sin((i + 1) / 12 * Math.PI) * 31
    for (const sign of [-1, 1]) {
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(52,82,37,0.48)' : 'rgba(226,237,165,0.62)'
      ctx.lineWidth = 0.9
      ctx.beginPath()
      ctx.moveTo(64, y)
      ctx.quadraticCurveTo(64 + sign * spread * 0.55, y - 2, 64 + sign * spread, y - 9)
      ctx.stroke()
    }
  }
  for (let i = 0; i < 90; i++) {
    const y = 18 + rand() * 220
    const x = 28 + rand() * 72
    ctx.fillStyle = rand() > 0.5 ? 'rgba(220,228,159,0.14)' : 'rgba(35,65,28,0.12)'
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 3)
  }
  ctx.restore()

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function installWind(material, windTime) {
  material.onBeforeCompile = shader => {
    shader.uniforms.birchTime = windTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
#include <common>
attribute float windWeight;
uniform float birchTime;`).replace('#include <begin_vertex>', `
#include <begin_vertex>
float phase = dot(position.xz, vec2(0.83, 1.27));
float sway = sin(birchTime * 1.12 + phase) + 0.26 * sin(birchTime * 1.93 + phase * 1.7);
transformed.xz += vec2(0.72, 0.58) * sway * 0.095 * windWeight * (0.5 + position.y * 0.04);`)
  }
}

export const birchPatterns = ['A', 'B', 'C']

export function chooseBirchPattern(unit) {
  return birchPatterns[Math.min(birchPatterns.length - 1, Math.floor(unit * birchPatterns.length))]
}

export function createBirch(seed, pattern = chooseBirchPattern(randomFrom((seed ^ 0x2F451A97) >>> 0)()), { lod = 'near' } = {}) {
  const detail = birchDetail[lod]
  if (!detail) throw new Error('Unknown birch level of detail: ' + lod)
  if (!birchPatterns.includes(pattern)) throw new Error(`Unknown birch growth pattern: ${pattern}`)
  const rand = randomFrom(seed)
  const height = birchHeight(seed)
  rand()
  const wood = batch()
  const foliage = batch()
  const crownCells = new Set()
  const trunkRadius = height * (0.021 + rand() * 0.003)
  const lean = rand() * 0.53 - 0.265
  const trunkPhaseX = rand() * tau
  const trunkPhaseZ = rand() * tau
  const barkColor = new Color('#ffffff')
  const branchColor = new Color('#e5dfce')
  const leafColors = ['#d4e4ad', '#efe8b6', '#bdcf94', '#e1dda8'].map(color => new Color(color))
  const trunk = t => new Vector3(
    lean * t + Math.sin(t * 4.5 + trunkPhaseX) * t * 0.08 + Math.sin(t * 10 + trunkPhaseZ) * t * 0.022,
    height * t - 0.06,
    Math.sin(t * 4.1 + trunkPhaseZ) * t * 0.10 + Math.sin(t * 8.7 + trunkPhaseX) * t * 0.024,
  )
  const trunkWidth = t => trunkRadius * (Math.pow(1 - t, 0.91) + 0.018 + 0.26 * Math.exp(-19 * t))

  const crownProfile = h => Math.pow(
    Math.sin(Math.PI * MathUtils.clamp((h - 0.12) / 0.88, 0, 1)),
    0.68,
  )

  function leafCluster(center, heading, h, branchLength) {
    const profile = crownProfile(h)
    const expectedRadius = Math.max(0.45, height * 0.26 * profile)
    const radialDistance = Math.hypot(center.x, center.z)
    const shell = MathUtils.clamp(radialDistance / (expectedRadius * 1.22), 0.18, 1)
    const verticalDensity = MathUtils.clamp((h - 0.17) / 0.22, 0, 1)
    const density = verticalDensity * (0.58 + shell * 0.42) * (0.78 + rand() * 0.42)
    if (density < 0.18) return

    const count = Math.max(5, Math.round((8 + rand() * 7) * density))
    const clusterRadius = (0.22 + Math.min(branchLength, 1.3) * 0.20) * (0.68 + shell * 0.32)
    for (let index = 0; index < count; index++) {
      const angle = rand() * tau
      const spread = Math.sqrt(rand()) * clusterRadius
      const base = center.clone()
        .addScaledVector(heading, (rand() - 0.42) * clusterRadius)
        .add(new Vector3(Math.cos(angle) * spread, (rand() - 0.5) * clusterRadius, Math.sin(angle) * spread))
      const direction = heading.clone().multiplyScalar(0.30)
        .add(new Vector3(Math.cos(angle), 0.12 + rand() * 0.7, Math.sin(angle)).multiplyScalar(0.70))
        .normalize()
      const leafLength = (0.22 + rand() * 0.19) * (0.88 + profile * 0.28)
      const tip = base.clone().addScaledVector(direction, leafLength)
      const tint = leafColors[Math.floor(rand() * leafColors.length)]
      const width = leafLength * (0.38 + rand() * 0.10)
      const roll = rand() * tau
      if (index % detail.leafStride !== 0) continue
      if (lod === 'far') {
        // Keep sparse intersecting leaf sprays that occupy the same crown volume.
        const cellSize = 1.12
        const cell = [base.x, base.y, base.z].map(axis => Math.floor(axis / cellSize)).join(',')
        if (crownCells.has(cell)) continue
        crownCells.add(cell)
        const radius = (0.36 + profile * 0.29) * (0.86 + shell * 0.25)
        const from = base.clone().addScaledVector(direction, -radius)
        tip.copy(base).addScaledVector(direction, radius)
        leaf(foliage, from, tip, radius * 0.85, tint, 0.80, roll, 2)
        leaf(foliage, from, tip, radius * 0.80, tint, 0.80, roll + Math.PI / 2, 2)
        continue
      }
      const crownGain = Math.sqrt(detail.leafStride)
      tip.copy(base).addScaledVector(direction, leafLength * crownGain)
      leaf(foliage, base, tip, width * crownGain, tint, 0.68 + h * 0.34, roll, detail.leafRows)
    }
  }

  function growBranch(start, heading, length, radius, depth, growthHeight) {
    const direction = heading.clone().normalize()
    const side = new Vector3(-direction.z, 0, direction.x)
    if (side.lengthSq() < 0.001) side.set(1, 0, 0)
    else side.normalize()
    const bend = (rand() - 0.5) * 0.16
    const terminalDroop = depth === 0 ? 0.13 : 0
    const curve = t => start.clone()
      .addScaledVector(direction, length * t)
      .addScaledVector(up, length * (0.10 * t * t - terminalDroop * t ** 3))
      .addScaledVector(side, Math.sin(Math.PI * t) * length * bend)
    const taper = t => radius * (0.035 + 0.965 * Math.pow(1 - t, 0.88) + 0.18 * Math.exp(-15 * t))
    // Retain the main branches in every LOD so the silhouette has visible supports.
    if (depth >= (lod === 'far' ? 3 : 2) || radius >= detail.largestBranch) {
      const sides = lod === 'far' ? 4 : Math.min(detail.trunkSides, depth > 1 ? 6 : 5)
      const sections = lod === 'far' ? 2 : (depth > 1 ? 4 : 3)
      tube(wood, curve, taper, sides, sections, branchColor, 0.16 + (3 - depth) * 0.09)
    }

    const split = 0.54 + rand() * 0.16
    const joint = curve(split)
    const tangent = curve(Math.min(1, split + 0.025)).sub(curve(Math.max(0, split - 0.025))).normalize()
    const localHeight = joint.y / height
    if (depth <= 2 && localHeight > 0.30) {
      leafCluster(joint, tangent, localHeight, length * 0.62)
      if (depth === 2) {
        const outerPoint = curve(0.84)
        const outerHeading = curve(0.86).sub(curve(0.82)).normalize()
        leafCluster(outerPoint, outerHeading, outerPoint.y / height, length * 0.42)
      }
    }

    if (depth === 0) {
      const endpoint = curve(1)
      const endDirection = curve(1).sub(curve(0.96)).normalize()
      leafCluster(endpoint, endDirection, endpoint.y / height, length)
      return
    }

    const horizontal = new Vector3(tangent.x, 0, tangent.z)
    if (horizontal.lengthSq() < 0.001) horizontal.set(Math.cos(growthHeight), 0, Math.sin(growthHeight))
    else horizontal.normalize()
    const cross = new Vector3(-horizontal.z, 0, horizontal.x)
    for (const sign of [-1, 1]) {
      const childDirection = tangent.clone().multiplyScalar(0.69)
        .addScaledVector(horizontal, 0.10 + rand() * 0.12)
        .addScaledVector(cross, sign * (0.28 + rand() * 0.19))
        .addScaledVector(up, 0.10 + rand() * 0.16)
        .normalize()
      growBranch(joint, childDirection, length * (0.57 + rand() * 0.13),
        radius * (0.52 + rand() * 0.08), depth - 1, growthHeight + sign * 0.7)
    }

    if (depth >= 2 && rand() < 0.24) {
      const yaw = growthHeight + (rand() - 0.5) * 2.2
      const extraDirection = tangent.clone().multiplyScalar(0.61)
        .add(new Vector3(Math.cos(yaw), 0.24 + rand() * 0.22, Math.sin(yaw)).multiplyScalar(0.62))
        .normalize()
      growBranch(curve(0.46 + rand() * 0.16), extraDirection, length * (0.42 + rand() * 0.12),
        radius * 0.55, depth - 1, yaw)
    }
  }

  function makeLeader(start, heading, length, radius, phase) {
    const direction = heading.clone().normalize()
    const side = new Vector3(-direction.z, 0, direction.x).normalize()
    const bend = (rand() - 0.5) * 0.10
    const curve = t => start.clone()
      .addScaledVector(direction, length * t)
      .addScaledVector(up, length * 0.08 * t * t)
      .addScaledVector(side, Math.sin(Math.PI * t) * length * bend)
    const width = t => radius * (0.035 + 0.965 * Math.pow(1 - t, 0.90))
    tube(wood, curve, width, detail.trunkSides, Math.ceil(detail.trunkRows * 0.76), barkColor, 0.12)
    return { curve, width, phase }
  }

  function branchStem(curve, width, count, from, to, phase, lengthScale, depth) {
    for (let index = 0; index < count; index++) {
      const position = from + ((index + rand() * 0.62) / count) * (to - from)
      const start = curve(position)
      const h = start.y / height
      const angle = phase + index * goldenAngle + (rand() - 0.5) * 1.4
      const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle))
      const crown = crownProfile(h)
      const length = height * (0.075 + crown * 0.115) * (0.72 + rand() * 0.56) * lengthScale
      const heading = radial.clone().multiplyScalar(0.78 + rand() * 0.18)
        .addScaledVector(up, 0.24 + h * 0.43 + rand() * 0.20)
        .normalize()
      growBranch(start, heading, length, width(position) * (0.28 + rand() * 0.12), depth, angle)
    }
  }

  function makeDivergingLeaders(startHeight, count, spread, lengthFactor, phase) {
    const leaders = []
    const start = trunk(startHeight)
    const leaderLength = height * lengthFactor
    for (let index = 0; index < count; index++) {
      const offset = count === 1 ? 0 : (index - (count - 1) / 2) * spread
      const angle = phase + offset + (rand() - 0.5) * 0.18
      const direction = new Vector3(Math.cos(angle) * (0.31 + index * 0.11), 0.95 - index * 0.07, Math.sin(angle) * (0.31 + index * 0.11))
      const leader = makeLeader(start, direction, leaderLength * (1 - index * 0.13), trunkWidth(startHeight) * (0.66 - index * 0.11), angle)
      leaders.push(leader)
    }
    return leaders
  }

  const phase = rand() * tau
  if (pattern === 'B') {
    const forkHeight = 0.17 + rand() * 0.055
    const lowerTrunk = t => trunk(t * forkHeight)
    const lowerWidth = t => trunkWidth(t * forkHeight)
    tube(wood, lowerTrunk, lowerWidth, detail.trunkSides, Math.ceil(detail.trunkRows * 0.56), barkColor)
    branchStem(lowerTrunk, lowerWidth, 5, 0.16, 0.94, phase, 0.68, 2)
    const leaders = makeDivergingLeaders(forkHeight, 2, 2.60, (1.02 - forkHeight) / 0.95, phase)
    leaders.forEach((leader, index) => {
      branchStem(leader.curve, leader.width, 9, 0.12, 0.91, leader.phase + index, 0.72, 3)
      const tip = leader.curve(0.97)
      leafCluster(tip, leader.curve(1).sub(leader.curve(0.94)).normalize(), tip.y / height, 0.6)
    })
  } else {
    tube(wood, trunk, trunkWidth, detail.trunkSides, detail.trunkRows, barkColor)
    branchStem(trunk, trunkWidth, pattern === 'A' ? 15 : 12, 0.21, 0.87, phase, 1, 3)
    const tip = trunk(0.97)
    leafCluster(tip, trunk(1).sub(trunk(0.94)).normalize(), tip.y / height, 0.6)

    if (pattern === 'C') {
      // An irregular wide crown can develop several ascending scaffold limbs
      // below the main leader. Bark color darkens as branch diameters diminish.
      for (let index = 0; index < 3; index++) {
        const attachment = 0.33 + index * 0.12 + rand() * 0.04
        const angle = phase + index * goldenAngle + (rand() - 0.5) * 0.32
        const direction = new Vector3(Math.cos(angle) * 0.61, 0.73, Math.sin(angle) * 0.61)
        const length = height * (0.54 - index * 0.075 + rand() * 0.05)
        const limb = makeLeader(trunk(attachment), direction, length, trunkWidth(attachment) * (0.51 - index * 0.065), angle)
        branchStem(limb.curve, limb.width, 6, 0.2, 0.88, angle, 0.61, 2)
        const tip = limb.curve(0.96)
        leafCluster(tip, limb.curve(1).sub(limb.curve(0.91)).normalize(), tip.y / height, 0.62)
      }
    }
  }
  const woodMesh = geometry(wood)
  const foliageMesh = geometry(foliage)
  const bark = barkTexture(rand, lod === 'near')
  const leaves = leafTexture(seed ^ 0x71B17)
  const barkMaterial = new MeshStandardMaterial({ map: bark, vertexColors: true, roughness: 0.96 })
  const foliageMaterial = new MeshStandardMaterial({
    map: leaves, vertexColors: true, roughness: 0.86, side: DoubleSide,
    emissive: '#839846', emissiveIntensity: 0.11,
  })
  const windTime = { value: 0 }
  installWind(barkMaterial, windTime)
  installWind(foliageMaterial, windTime)
  const object = new Group()
  object.name = 'Procedural birch'
  object.add(new Mesh(woodMesh, barkMaterial), new Mesh(foliageMesh, foliageMaterial))
  return {
    object, windTime, pattern,
    trunkAt(y) {
      const t = Math.max(0, Math.min(1, y / height))
      return { center: trunk(t), radius: trunkWidth(t) }
    },
    dispose() {
      woodMesh.dispose()
      foliageMesh.dispose()
      bark.dispose()
      leaves.dispose()
      barkMaterial.dispose()
      foliageMaterial.dispose()
    },
  }
}






