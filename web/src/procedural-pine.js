// Seeded structure with separate wood and foliage buffers for future instanced stands.
import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group,
  Mesh, MeshStandardMaterial, SRGBColorSpace, Vector3,
} from 'three'

const up = new Vector3(0, 1, 0)
const tau = 2 * Math.PI
const goldenAngle = Math.PI * (3 - Math.sqrt(5))

function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0
    let n = Math.imul(seed ^ seed >>> 15, seed | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return ((n ^ n >>> 14) >>> 0) / 4294967296
  }
}

export function pineHeight(seed) {
  return 10.8 + randomFrom(seed)() * 2.4
}

function batch() {
  return { positions: [], uv: [], color: [], wind: [], indices: [] }
}

function vertex(out, p, u, v, color, weight) {
  out.positions.push(p.x, p.y, p.z)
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
      const ring = radius(t) * (1 + 0.07 * Math.cos(angle * 3))
      const p = center.clone().addScaledVector(right, Math.cos(angle) * ring)
        .addScaledVector(second, Math.sin(angle) * ring)
      vertex(out, p, side / sides, t, color, wind * t)
      if (row < sections && side < sides) {
        const a = base + row * (sides + 1) + side
        const b = a + sides + 1
        out.indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
}

function spray(out, from, toward, width, tint) {
  const axis = toward.clone().sub(from)
  const right = new Vector3().crossVectors(up, axis).normalize().multiplyScalar(width)
  const lift = new Vector3().crossVectors(axis, right).normalize().multiplyScalar(width * 0.80)
  for (const across of [right, lift]) {
    const base = out.positions.length / 3
    const weight = 0.44 + 0.045 * from.y
    vertex(out, from.clone().sub(across), 0, 0, tint, weight)
    vertex(out, from.clone().add(across), 1, 0, tint, weight)
    vertex(out, toward.clone().add(across), 1, 1, tint, weight)
    vertex(out, toward.clone().sub(across), 0, 1, tint, weight)
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
}

function needleTexture(coarse) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  const rand = randomFrom(29)
  const needleColors = ['#718b66', '#9eb389', '#567451', '#b3bf87', '#83a275']
  const tip = 12
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#766346'
  ctx.lineWidth = 3.8
  ctx.beginPath()
  ctx.moveTo(64, 251)
  ctx.quadraticCurveTo(67, 126, 62, tip)
  ctx.stroke()
  for (let i = 0; i < 150; i++) {
    const t = i / 150
    const y = 247 - t * 232
    const side = i % 2 ? -1 : 1
    const spread = (10 + rand() * 47) * Math.sin(Math.PI * (0.12 + 0.76 * t))
    ctx.strokeStyle = needleColors[i % needleColors.length]
    ctx.lineWidth = (coarse ? 3.8 : 1.5) + rand() * 1.6
    ctx.beginPath()
    ctx.moveTo(65 + (rand() - 0.5) * 5, y)
    ctx.quadraticCurveTo(64 + side * spread * 0.57, y - 3 - rand() * 9,
      64 + side * spread, y - 7 - rand() * 17)
    ctx.stroke()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function installWind(material, windTime) {
  material.onBeforeCompile = shader => {
    shader.uniforms.pineTime = windTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
#include <common>
attribute float windWeight;
uniform float pineTime;`).replace('#include <begin_vertex>', `
#include <begin_vertex>
float phase = dot(position.xz, vec2(1.1, 1.6));
float sway = sin(pineTime * 1.22 + phase) + 0.30 * sin(pineTime * 2.1 + phase * 1.8);
transformed.xz += vec2(0.78, 0.49) * sway * 0.10 * windWeight * (0.45 + position.y * 0.045);`)
  }
}

const pineDetail = {
  near: { trunk: [10, 17], branch: [5, 5], stride: 1, twigStride: 1, sprays: 4 },
  mid: { trunk: [7, 11], branch: [4, 3], stride: 1, twigStride: 2, sprays: 2 },
  far: { trunk: [5, 7], branch: [3, 2], stride: 2, twigStride: 3, sprays: 1 },
}

export function createPine(seed, { lod = 'near', rootDepth = 0 } = {}) {
  const detail = pineDetail[lod]
  if (!detail) throw new Error(`Unknown pine detail: ${lod}`)
  const rand = randomFrom(seed)
  const height = pineHeight(seed)
  rand()
  const wood = batch()
  const needle = batch()
  const trunkRadius = height * (0.020 + rand() * 0.006)
  const lean = rand() * 0.54 - 0.27
  const woodTint = new Color('#78634f')
  const twigTint = new Color('#695541')
  const tipTint = new Color('#d6e3c0')
  const shadeTint = new Color('#aebfa7')
  const tight = 0.87 + rand() * 0.26
  const trunk = t => new Vector3(
    lean * t + Math.sin(t * 5) * t * 0.15,
    height * t - 0.08 - rootDepth * Math.max(0, 1 - t / 0.10) ** 2,
    Math.sin(t * 5.5) * t * 0.18,
  )
  const trunkWidth = t => trunkRadius * (Math.pow(1 - t, 0.84) + 0.012 + 0.32 * Math.exp(-20 * t))
  tube(wood, trunk, trunkWidth, ...detail.trunk, woodTint)

  // Eastern white pine keeps a straight leader with irregular annual whorls.
  // Seed each limb separately so dropping branches never changes surviving limbs.
  for (let tier = 0; tier < 11; tier++) {
    const level = 0.25 + tier * 0.064
    const whorlRand = randomFrom(seed ^ Math.imul(tier + 1, 0x9E3779B1))
    const count = (tier > 7 ? 3 : 4) + Math.floor(whorlRand() * 3)
    const phase = tier * goldenAngle + whorlRand() * 0.60
    for (let b = 0; b < count; b++) {
      if ((b + tier) % detail.stride !== 0) continue
      const limbRand = randomFrom(seed ^ Math.imul(tier + 1, 0x85EBCA6B) ^ Math.imul(b + 1, 0xC2B2AE35))
      const h = level + (limbRand() - 0.5) * 0.039
      const phi = phase + b / count * tau + (limbRand() - 0.5) * 0.46
      const radial = new Vector3(Math.cos(phi), 0, Math.sin(phi))
      const lateral = new Vector3(-radial.z, 0, radial.x)
      const origin = trunk(h)
      const length = height * tight * 0.37 * Math.pow(1 - h, 0.92) * (0.70 + limbRand() * 0.59)
      const dip = (1 - h) * (0.095 + limbRand() * 0.17)
      const sweep = (limbRand() - 0.5) * 0.22
      const curve = t => origin.clone().addScaledVector(radial, length * t)
        .addScaledVector(lateral, Math.sin(t * 2.35) * length * sweep)
        .addScaledVector(up, length * (-dip * Math.sin(t * Math.PI) + (0.05 + h * 0.26) * t ** 2))
      const limbRadius = trunkWidth(h) * (0.25 + limbRand() * 0.10)
      tube(wood, curve, t => limbRadius * (1.015 - t), ...detail.branch, woodTint, 0.24)

      const forks = 4 + Math.round((1 - h) * 5)
      for (let j = 0; j < forks; j += detail.twigStride) {
        const twigRand = randomFrom(seed ^ Math.imul(tier * 16 + b + 1, 0x27D4EB2D) ^ Math.imul(j + 1, 0x165667B1))
        const t = 0.32 + j / forks * 0.65 + twigRand() * 0.026
        const start = curve(t)
        const yaw = phi + (j % 2 ? 1 : -1) * (0.56 + twigRand() * 0.76)
        const reach = length * (0.14 + (1 - t) * 0.46) * (0.73 + twigRand() * 0.48)
        const along = new Vector3(Math.cos(yaw), 0.12 + twigRand() * 0.28, Math.sin(yaw))
        const tip = along.clone().multiplyScalar(reach).add(start)
        const twig = u => start.clone().lerp(tip, u).addScaledVector(up, -Math.sin(u * Math.PI) * reach * 0.14)
        if (lod !== 'far') tube(wood, twig, u => limbRadius * (1 - t) * (0.36 - u * 0.32), 3, lod === 'near' ? 2 : 1, twigTint, 0.38)

        for (let k = 0; k < detail.sprays; k++) {
          const u = (k + 1) / detail.sprays * 0.85
          const node = twig(u)
          const skew = yaw + (k % 2 ? 1 : -1) * (0.20 + twigRand() * 0.67)
          const size = (0.19 + twigRand() * 0.14) * (1 + reach * 0.64)
          const broad = lod === 'far' ? 1.73 : lod === 'mid' ? 1.21 : 1
          const end = node.clone().add(new Vector3(Math.cos(skew), (twigRand() - 0.26) * 0.72, Math.sin(skew)).multiplyScalar(size * 1.9 * broad))
          spray(needle, node, end, size * 0.63 * broad, u > 0.57 ? tipTint : shadeTint)
        }
      }
      const start = curve(lod === 'far' ? 0.55 : 0.75)
      spray(needle, start, curve(1).addScaledVector(radial, 0.23), 0.16 + length * (lod === 'far' ? 0.17 : 0.10), tipTint)
    }
  }
  for (let i = 0; i < 10; i += detail.stride) {
    const origin = trunk(0.895 + i * 0.011)
    const end = origin.clone().add(new Vector3(Math.cos(i * goldenAngle), 0.72, Math.sin(i * goldenAngle)).multiplyScalar(0.34))
    spray(needle, origin, end, lod === 'far' ? 0.16 : 0.12, tipTint)
  }

  const woodMesh = geometry(wood)
  const needleMesh = geometry(needle)
  const atlas = needleTexture(lod !== 'near')
  const barkMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.94 })
  const foliageMaterial = new MeshStandardMaterial({
    map: atlas, vertexColors: true, roughness: 0.88, side: DoubleSide, alphaTest: lod === 'near' ? 0.31 : 0.23, alphaToCoverage: true,
    emissive: new Color('#334733'), emissiveIntensity: 0.18,
  })
  const windTime = { value: 0 }
  installWind(barkMaterial, windTime)
  installWind(foliageMaterial, windTime)
  const object = new Group()
  object.name = 'Procedural pine'
  object.add(new Mesh(woodMesh, barkMaterial), new Mesh(needleMesh, foliageMaterial))
  return {
    object, windTime,
    trunkAt(y) {
      const t = Math.max(0, Math.min(1, y / height))
      return { center: trunk(t), radius: trunkWidth(t) }
    },
    dispose() {
      woodMesh.dispose()
      needleMesh.dispose()
      atlas.dispose()
      barkMaterial.dispose()
      foliageMaterial.dispose()
    },
  }
}





