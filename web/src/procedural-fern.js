import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group,
  MathUtils, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector3,
} from 'three'

const up = new Vector3(0, 1, 0)
const tau = 2 * Math.PI
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
const fernLods = {
  near: { stride: 1, bladeSections: 8, sides: 6, sections: 14 },
  mid: { stride: 2, bladeSections: 5, sides: 4, sections: 8 },
  far: { stride: 4, bladeSections: 3, sides: 3, sections: 5 },
}

function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0
    let n = Math.imul(seed ^ seed >>> 15, seed | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return ((n ^ n >>> 14) >>> 0) / 4294967296
  }
}

export function fernHeight(seed) {
  return 1.15 + randomFrom(seed)() * 0.45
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
      const ring = radius(t) * (1 + 0.05 * Math.cos(angle * 3 + t * 7))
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

function blade(out, from, to, width, color, wind, roll, sections = 8) {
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
      .addScaledVector(normal, Math.sin(Math.PI * t) * width * 0.11)
    const taper = Math.pow(Math.sin(Math.PI * t), 0.76)
    const lobing = 0.90 + 0.10 * Math.cos(t * sections * Math.PI)
    const halfWidth = width * taper * lobing
    for (let edge = 0; edge <= 1; edge++) {
      const sign = edge === 0 ? -1 : 1
      const point = center.clone().addScaledVector(side, halfWidth * sign)
      vertex(out, point, edge, t, color, wind)
    }
    if (row < sections) {
      const a = base + row * 2
      const b = a + 2
      out.indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
}

function leafTexture(seed) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  const rand = randomFrom(seed)
  const fill = ctx.createLinearGradient(0, 0, 128, 0)
  fill.addColorStop(0, '#4d7639')
  fill.addColorStop(0.5, '#8eaf55')
  fill.addColorStop(1, '#5b8240')
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = 'rgba(222,232,159,0.76)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(64, 250)
  ctx.quadraticCurveTo(58, 126, 64, 6)
  ctx.stroke()
  for (let row = 0; row < 17; row++) {
    const y = 18 + row * 13
    const spread = 8 + Math.sin((row + 1) / 18 * Math.PI) * 40
    for (const sign of [-1, 1]) {
      ctx.strokeStyle = row % 3 === 0 ? 'rgba(39,70,34,0.52)' : 'rgba(221,233,163,0.64)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(64, y)
      ctx.quadraticCurveTo(64 + sign * spread * 0.55, y - 3, 64 + sign * spread, y - 9)
      ctx.stroke()
    }
  }
  for (let i = 0; i < 80; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(235,240,173,0.12)' : 'rgba(34,66,34,0.12)'
    ctx.fillRect(16 + rand() * 96, rand() * 256, 1 + rand() * 2, 1 + rand() * 3)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function installWind(material, windTime) {
  material.onBeforeCompile = shader => {
    shader.uniforms.fernTime = windTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
#include <common>
attribute float windWeight;
uniform float fernTime;`).replace('#include <begin_vertex>', `
#include <begin_vertex>
float phase = dot(position.xz, vec2(1.13, 0.71));
float sway = sin(fernTime * 1.35 + phase) + 0.24 * sin(fernTime * 2.1 + phase * 1.8);
transformed.xz += vec2(0.66, 0.75) * sway * 0.07 * windWeight * (0.65 + position.y * 0.35);`)
  }
}

export function createFern(seed, detail = 'primary', options = {}) {
  if (!['primary', 'secondary'].includes(detail)) throw new Error(`Unknown fern leaflet detail: ${detail}`)

  const lod = options.lod ?? 'near'
  const profile = fernLods[lod]
  if (!profile) throw new Error('Unknown fern LOD: ' + lod)

  const rand = randomFrom(seed)
  const detailRand = randomFrom((seed ^ 0x4F3A9) >>> 0)
  const height = fernHeight(seed)
  const rachises = batch()
  const foliage = batch()
  const frondLayout = []
  const rachisColor = new Color('#7f8f4d')
  const leafletColors = ['#c8df8b', '#d4e69a', '#e3edac', '#a7c671', '#bed784', '#97b45e'].map(color => new Color(color))
  const groundOffset = typeof options.groundOffset === 'function' ? options.groundOffset : () => 0

  let leaves = options.leafNodes
  if (!leaves) {
    const frondCount = 7 + Math.floor(rand() * 5)
    const firstAngle = rand() * tau
    const rotationSign = rand() < 0.5 ? -1 : 1
    const placementRadius = 0.32 + rand() * 0.14
    const placementNode = new Vector3(
      Math.cos(firstAngle) * placementRadius, 0, Math.sin(firstAngle) * placementRadius,
    )
    leaves = []
    for (let frondIndex = 0; frondIndex < frondCount; frondIndex++) {
      const progress = frondIndex / (frondCount - 1)
      if (frondIndex > 0) {
        const inward = placementNode.clone().setY(0).negate().normalize()
        if (inward.lengthSq() < 1e-6) inward.set(-Math.cos(firstAngle), 0, -Math.sin(firstAngle))
        const tangent = new Vector3(-inward.z, 0, inward.x).multiplyScalar(rotationSign)
        const step = placementRadius / (frondCount - 1) * (0.76 + rand() * 0.48)
        placementNode.addScaledVector(inward, step)
          .addScaledVector(tangent, step * (0.30 + rand() * 0.46))
        const maximumRadius = placementRadius * (1 - progress * 0.88)
        if (placementNode.length() > maximumRadius) placementNode.setLength(maximumRadius)
      }
      const root = placementNode.clone().add(new Vector3((rand() - 0.5) * 0.035, 0, (rand() - 0.5) * 0.035))
      const angle = firstAngle + rotationSign * frondIndex * goldenAngle * 0.54 + (rand() - 0.5) * 0.56
      const frondScale = 0.82 + rand() * 0.34
      const inclination = MathUtils.clamp(
        MathUtils.lerp(0.14, 0.92, progress) + (rand() - 0.5) * 0.14,
        0.10, 1.02,
      )
      leaves.push({
        root: [root.x, root.z],
        angle,
        inclination,
        scale: frondScale,
        length: height * (0.74 + rand() * 0.28) * frondScale,
        widthScale: 0.84 + rand() * 0.38,
        arch: 0.03 + rand() * 0.055,
        tipDroop: 0.07 + rand() * 0.08,
        sideBend: (rand() - 0.5) * 0.15,
        tintBias: rand(),
      })
    }
  }

  for (const leaf of leaves) {
    const [rx, rz] = leaf.root
    const rootY = groundOffset(rx, rz)
    const root = new Vector3(rx, rootY, rz)
    const angle = leaf.angle
    const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const across = new Vector3(-radial.z, 0, radial.x)
    const frondScale = leaf.scale
    const frondLength = leaf.length
    const inclination = leaf.inclination
    const horizontalReach = Math.cos(inclination)
    const verticalRise = Math.sin(inclination)
    const outwardReach = 0.05 + rand() * 0.09
    const backSweep = 0.08 + rand() * 0.10
    const arch = leaf.arch ?? (0.04 + rand() * 0.05)
    const tipDroop = leaf.tipDroop ?? (0.08 + rand() * 0.06)
    const sideBend = leaf.sideBend ?? ((rand() - 0.5) * 0.12)
    const widthScale = leaf.widthScale ?? 1
    const tipX = rx + radial.x * frondLength * horizontalReach
    const tipZ = rz + radial.z * frondLength * horizontalReach
    const tipSlopeFollow = (groundOffset(tipX, tipZ) - rootY) * horizontalReach * 0.72
    frondLayout.push({ root: [rx, rz], angle, inclination, scale: frondScale, length: frondLength })
    const curve = t => root.clone()
      .addScaledVector(up, frondLength * (verticalRise * t + arch * Math.sin(Math.PI * t) - tipDroop * t * t) + tipSlopeFollow * t)
      .addScaledVector(radial, frondLength * (horizontalReach * t + outwardReach * Math.sin(Math.PI * t) * 0.22 - backSweep * t * t))
      .addScaledVector(across, frondLength * (Math.sin(Math.PI * t) * sideBend + 0.018 * t * Math.sin(t * 9 + angle)))
    const rachisRadius = t => frondLength * (0.0085 * (1 - t) + 0.0022)
    tube(rachises, curve, rachisRadius, profile.sides, profile.sections, rachisColor, 0.50)

    const nodeCount = 15 + Math.floor(rand() * 6)
    for (let nodeIndex = 0; nodeIndex < nodeCount; nodeIndex++) {
      const t = 0.09 + (nodeIndex + 0.5 + (rand() - 0.5) * 0.42) / nodeCount * 0.82
      const node = curve(t)
      const taper = Math.pow(Math.sin(Math.PI * t), 0.79) * (1 - 0.47 * t)
      for (const sign of [-1, 1]) {
        const pinnaLength = frondLength * (0.047 + taper * 0.195) * widthScale * (0.82 + rand() * 0.36)
        const direction = across.clone().multiplyScalar(sign * (0.88 + rand() * 0.07))
          .addScaledVector(radial, 0.22 + rand() * 0.12)
          .addScaledVector(up, 0.04 + rand() * 0.12)
          .normalize()
        const pinnaCurve = u => node.clone()
          .addScaledVector(direction, pinnaLength * u)
          .addScaledVector(radial, pinnaLength * 0.09 * u * u)
          .addScaledVector(up, pinnaLength * (0.03 * u + 0.05 * Math.sin(Math.PI * u)))
        const tintIndex = Math.floor(((detailRand() * 0.65) + (leaf.tintBias ?? 0.5) * 0.35) * leafletColors.length) % leafletColors.length
        const tint = leafletColors[tintIndex]
        const wind = 0.62 + t * 0.28

        // Preserve the outer silhouette as the pinnae between shared samples are removed.
        if (nodeIndex % profile.stride !== 0 && nodeIndex !== nodeCount - 1) continue
        if (detail === 'primary' || lod !== 'near') {
          blade(foliage, node, pinnaCurve(1), pinnaLength * (0.18 + taper * 0.07) * Math.pow(profile.stride, 0.56),
            tint, wind, angle + sign, profile.bladeSections)
          continue
        }

        tube(rachises, pinnaCurve, u => pinnaLength * (0.018 * (1 - u) + 0.004), 4, 5, rachisColor, wind * 0.7)
        const pinnaAxis = pinnaCurve(0.98).sub(pinnaCurve(0.02)).normalize()
        const pinnaSide = new Vector3().crossVectors(pinnaAxis, up).normalize()
        const childCount = Math.max(5, Math.round(pinnaLength * 23))
        for (let childIndex = 0; childIndex < childCount; childIndex++) {
          const childT = 0.12 + (childIndex + 0.5) / childCount * 0.76
          const childBase = pinnaCurve(childT)
          const childTaper = Math.pow(Math.sin(Math.PI * childT), 0.72)
          for (const childSign of [-1, 1]) {
            const childLength = pinnaLength * (0.10 + childTaper * 0.11) * (0.82 + detailRand() * 0.36)
            const childDirection = pinnaSide.clone().multiplyScalar(childSign * 0.84)
              .addScaledVector(pinnaAxis, 0.20)
              .addScaledVector(up, 0.07 + detailRand() * 0.11)
              .normalize()
            const childTip = childBase.clone().addScaledVector(childDirection, childLength)
            const childTint = leafletColors[Math.floor(detailRand() * leafletColors.length)]
            blade(foliage, childBase, childTip, childLength * (0.22 + detailRand() * 0.06),
              childTint, wind, angle + childSign)
          }
        }
      }
    }

    const tipColor = leafletColors[Math.floor(detailRand() * leafletColors.length)]
    blade(foliage, curve(0.86), curve(1), frondLength * 0.035 * widthScale, tipColor, 0.90, angle, profile.bladeSections)
  }

  const rachisMesh = geometry(rachises)
  const foliageMesh = geometry(foliage)
  const atlas = leafTexture(seed ^ 0xF3A9)
  const rachisMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })
  const foliageMaterial = new MeshStandardMaterial({
    map: atlas, vertexColors: true, roughness: 0.82, side: DoubleSide,
    emissive: '#425827', emissiveIntensity: 0.13,
  })
  const windTime = { value: 0 }
  installWind(rachisMaterial, windTime)
  installWind(foliageMaterial, windTime)
  const object = new Group()
  object.name = `Procedural fern (${detail} pinnae)`
  object.add(new Mesh(rachisMesh, rachisMaterial), new Mesh(foliageMesh, foliageMaterial))
  return {
    object, windTime, height, frondLayout,
    dispose() {
      rachisMesh.dispose()
      foliageMesh.dispose()
      atlas.dispose()
      rachisMaterial.dispose()
      foliageMaterial.dispose()
    },
  }
}

