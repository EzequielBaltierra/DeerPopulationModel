import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group,
  MathUtils, Mesh, MeshStandardMaterial, Vector3,
} from 'three'

const up = new Vector3(0, 1, 0)
const tau = Math.PI * 2
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
const grassVerticesPerBlade = 5
const meadowsweetLods = {
  near: { stride: 1, stemSides: 5, stemSections: 10, leafSections: 10, flowersPerBranch: 5 },
  mid: { stride: 2, stemSides: 4, stemSections: 6, leafSections: 5, flowersPerBranch: 3 },
  far: { stride: 4, stemSides: 3, stemSections: 4, leafSections: 3, flowersPerBranch: 1 },
}

function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0
    let n = Math.imul(seed ^ seed >>> 15, seed | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return ((n ^ n >>> 14) >>> 0) / 4294967296
  }
}

export function meadowsweetHeight(seed) {
  return 1.30 + randomFrom((seed ^ 0x7F4A7C15) >>> 0)() * 0.52
}

function batch() {
  return { positions: [], color: [], wind: [], indices: [] }
}

function vertex(out, point, color, wind = 0) {
  out.positions.push(point.x, point.y, point.z)
  out.color.push(color.r, color.g, color.b)
  out.wind.push(wind)
}

function geometry(data) {
  const result = new BufferGeometry()
  result.setAttribute('position', new Float32BufferAttribute(data.positions, 3))
  result.setAttribute('color', new Float32BufferAttribute(data.color, 3))
  result.setAttribute('windWeight', new Float32BufferAttribute(data.wind, 1))
  result.setIndex(data.indices)
  result.computeVertexNormals()
  return result
}

function addTube(out, curve, radius, sides, sections, color, wind = 0) {
  const first = out.positions.length / 3
  for (let row = 0; row <= sections; row++) {
    const t = row / sections
    const center = curve(t)
    const tangent = curve(Math.min(1, t + 0.01))
      .sub(curve(Math.max(0, t - 0.01))).normalize()
    const guide = Math.abs(tangent.y) > 0.9 ? new Vector3(1, 0, 0) : up
    const right = new Vector3().crossVectors(guide, tangent).normalize()
    const second = new Vector3().crossVectors(tangent, right).normalize()
    for (let side = 0; side <= sides; side++) {
      const angle = side / sides * tau
      const point = center.clone()
        .addScaledVector(right, Math.cos(angle) * radius(t))
        .addScaledVector(second, Math.sin(angle) * radius(t))
      vertex(out, point, color, wind * t)
      if (row < sections && side < sides) {
        const a = first + row * (sides + 1) + side
        const b = a + sides + 1
        out.indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
}

function addGrassBlade(out, base, tip, width, color, highlight, roll) {
  const axis = tip.clone().sub(base).normalize()
  const hint = new Vector3(Math.cos(roll), 0, Math.sin(roll))
  const side = new Vector3().crossVectors(axis, hint).normalize()
  const normal = new Vector3().crossVectors(axis, side).normalize()
  const length = base.distanceTo(tip)
  const middle = base.clone().lerp(tip, 0.53)
    .addScaledVector(normal, width * 0.08)
  const halfWidth = width * 0.5
  const points = [
    base,
    middle.clone().addScaledVector(side, -halfWidth),
    tip,
    middle.clone().addScaledVector(side, halfWidth),
    middle,
  ]
  const first = out.positions.length / 3
  points.forEach((point, index) => vertex(
    out, point, index === 4 ? highlight : color, 0.24 + index * 0.16,
  ))
  out.indices.push(
    first, first + 1, first + 4,
    first + 1, first + 2, first + 4,
    first + 2, first + 3, first + 4,
    first + 3, first, first + 4,
  )
  return grassVerticesPerBlade
}

function addLeafBlade(out, from, to, width, color, wind, roll, sections) {
  const axis = to.clone().sub(from)
  const length = axis.length()
  axis.normalize()
  const hint = new Vector3(Math.cos(roll), 0.34, Math.sin(roll))
  const side = new Vector3().crossVectors(axis, hint).normalize()
  const normal = new Vector3().crossVectors(side, axis).normalize()
  const first = out.positions.length / 3
  for (let row = 0; row <= sections; row++) {
    const t = row / sections
    const center = from.clone().addScaledVector(axis, length * t)
      .addScaledVector(normal, Math.sin(Math.PI * t) * width * 0.08)
    const tooth = sections > 5 && row % 2 ? 0.83 : 1
    const halfWidth = width * Math.pow(Math.sin(Math.PI * t), 0.82) * 0.5 * tooth
    vertex(out, center.clone().addScaledVector(side, -halfWidth), color, wind)
    vertex(out, center.clone().addScaledVector(side, halfWidth), color, wind)
    if (row < sections) {
      const a = first + row * 2
      const b = a + 2
      out.indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
}

function addSimpleLeaf(stems, leaves, root, angle, length, leafColor, stemColor, profile) {
  const direction = new Vector3(Math.cos(angle), 0.25, Math.sin(angle)).normalize()
  const base = root.clone().addScaledVector(direction, length * 0.17)
  const tip = root.clone().addScaledVector(direction, length).addScaledVector(up, -length * 0.14)
  const rib = t => root.clone().lerp(base, t)
  addTube(stems, rib, () => length * 0.013, 3, 1, stemColor, 0.42)
  addLeafBlade(leaves, base, tip, length * 0.38, leafColor, 0.65, angle, profile.leafSections)
}

function addFloret(out, center, tangent, radial, size, petalColor, coreColor, wind) {
  const axis = tangent.clone().normalize()
  const across = new Vector3().crossVectors(axis, radial).normalize()
  for (let petal = 0; petal < 5; petal++) {
    const angle = petal / 5 * tau
    const direction = radial.clone().multiplyScalar(Math.cos(angle))
      .addScaledVector(across, Math.sin(angle)).normalize()
    const lateral = new Vector3().crossVectors(axis, direction).normalize()
    const root = center.clone().addScaledVector(direction, size * 0.10)
    const tip = center.clone().addScaledVector(direction, size * 0.72)
      .addScaledVector(axis, size * 0.16)
    const left = center.clone().addScaledVector(direction, size * 0.42)
      .addScaledVector(lateral, size * 0.22)
    const right = center.clone().addScaledVector(direction, size * 0.42)
      .addScaledVector(lateral, -size * 0.22)
    const first = out.positions.length / 3
    for (const point of [root, left, tip, right]) vertex(out, point, petalColor, wind)
    out.indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }

  const first = out.positions.length / 3
  const pollenRadius = size * 0.13
  vertex(out, center, coreColor, wind)
  for (let index = 0; index <= 5; index++) {
    const angle = index / 5 * tau
    const point = center.clone()
      .addScaledVector(radial, Math.cos(angle) * pollenRadius)
      .addScaledVector(across, Math.sin(angle) * pollenRadius)
    vertex(out, point, coreColor, wind)
    if (index < 5) out.indices.push(first, first + index + 1, first + index + 2)
  }
}

function installWind(material, windTime) {
  material.onBeforeCompile = shader => {
    shader.uniforms.meadowsweetTime = windTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
#include <common>
attribute float windWeight;
uniform float meadowsweetTime;`).replace('#include <begin_vertex>', `
#include <begin_vertex>
float phase = dot(position.xz, vec2(0.93, 1.31));
float sway = sin(meadowsweetTime * 1.15 + phase) + 0.22 * sin(meadowsweetTime * 1.9 + phase * 1.7);
transformed.xz += vec2(0.74, 0.67) * sway * 0.035 * windWeight * (0.65 + position.y * 0.12);`)
  }
}

export function createMeadowsweet(seed, options = {}) {
  const lod = options.lod ?? 'near'
  const profile = meadowsweetLods[lod]
  if (!profile) throw new Error('Unknown meadowsweet LOD: ' + lod)
  const rand = randomFrom(seed)
  const height = meadowsweetHeight(seed)
  const groundOffset = typeof options.groundOffset === 'function' ? options.groundOffset : () => 0
  const flowerGroupCount = 2 + Math.floor(rand() * 5)
  const flowerGroups = [{ x: (rand() - 0.5) * 0.12, z: (rand() - 0.5) * 0.12, angle: rand() * tau }]
  for (let index = 1; index < flowerGroupCount; index++) {
    const angle = (index - 1) / Math.max(1, flowerGroupCount - 1) * tau + (rand() - 0.5) * 0.65
    const distance = 0.28 + rand() * 0.56
    flowerGroups.push({ x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, angle })
  }

  // Intersperse dedicated grass bundles between the flower groups and along outer gaps.
  const grassLocations = []
  for (let index = 0; index < flowerGroupCount; index++) {
    const a = flowerGroups[index]
    const b = flowerGroups[(index + 1) % flowerGroupCount]
    const midX = (a.x + b.x) * 0.5
    const midZ = (a.z + b.z) * 0.5
    const radialAngle = Math.atan2(midZ, midX) + (rand() - 0.5) * 0.45
    const push = 0.18 + rand() * 0.36
    grassLocations.push({
      x: midX + Math.cos(radialAngle) * push,
      z: midZ + Math.sin(radialAngle) * push,
    })
  }
  const extraTufts = 2 + Math.floor(rand() * 4)
  for (let index = 0; index < extraTufts; index++) {
    const angle = rand() * tau
    const distance = 0.14 + rand() * 0.72
    grassLocations.push({ x: Math.cos(angle) * distance, z: Math.sin(angle) * distance })
  }

  const grassMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: DoubleSide })
  const stemMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, side: DoubleSide })
  const leafMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.83, side: DoubleSide, emissive: '#41642e', emissiveIntensity: 0.15 })
  const flowerMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.76, side: DoubleSide, emissive: '#efdfc3', emissiveIntensity: 0.10 })
  const materials = [grassMaterial, stemMaterial, leafMaterial, flowerMaterial]
  const geometries = []
  const object = new Group()
  object.name = 'Procedural meadowsweet clump'
  const grass = new Group()
  grass.name = 'Grass patches'
  const stems = new Group()
  stems.name = 'Flowering stems and leaves'
  const flowers = new Group()
  flowers.name = 'Terminal flower panicles'
  object.add(grass, stems, flowers)
  const grassPatches = []
  const stemGroups = []
  const flowerHeads = []
  const stemsPerPatch = []
  let grassBladeCount = 0

  function addMesh(parent, data, material, name) {
    const meshGeometry = geometry(data)
    geometries.push(meshGeometry)
    const mesh = new Mesh(meshGeometry, material)
    mesh.name = name
    parent.add(mesh)
    return mesh
  }

  const grassColors = ['#71834a', '#8e9f57', '#a8ad69', '#637b43', '#7c944d'].map(color => new Color(color))
  for (let patchIndex = 0; patchIndex < grassLocations.length; patchIndex++) {
    const patchPosition = grassLocations[patchIndex]
    const patch = new Group()
    patch.name = `Grass patch ${patchIndex + 1}`
    patch.position.set(patchPosition.x, groundOffset(patchPosition.x, patchPosition.z), patchPosition.z)
    const grassBatch = batch()
    const bladeCount = 10 + Math.floor(rand() * 17)
    for (let bladeIndex = 0; bladeIndex < bladeCount; bladeIndex++) {
      const angle = bladeIndex * goldenAngle + (rand() - 0.5) * 0.88
      const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle))
      const across = new Vector3(-radial.z, 0, radial.x)
      const rootRadius = 0.03 + rand() * 0.24
      const base = radial.clone().multiplyScalar(rootRadius)
        .addScaledVector(across, (rand() - 0.5) * 0.14)
      base.y = 0.015
      const bladeLength = height * (0.11 + rand() * 0.15)
      const tip = base.clone()
        .addScaledVector(up, bladeLength)
        .addScaledVector(radial, bladeLength * (0.10 + rand() * 0.42))
        .addScaledVector(across, (rand() - 0.5) * bladeLength * 0.26)
      const tint = grassColors[Math.floor(rand() * grassColors.length)]
      const highlight = tint.clone().lerp(new Color('#d5cf7f'), 0.24)
      const bladeWidth = height * (0.010 + rand() * 0.010)
      if (bladeIndex % profile.stride === 0) {
        addGrassBlade(grassBatch, base, tip, bladeWidth * Math.sqrt(profile.stride), tint, highlight, angle)
      }
    }
    const renderedBladeCount = Math.ceil(bladeCount / profile.stride)
    grassBladeCount += renderedBladeCount
    patch.userData = { bladeCount: renderedBladeCount, verticesPerBlade: grassVerticesPerBlade }
    addMesh(patch, grassBatch, grassMaterial, `Five-point grass blades (${renderedBladeCount})`)
    grass.add(patch)
    grassPatches.push(patch)
  }

  const petalColors = ['#f8f2dd', '#f4eddc', '#faf5e5', '#f6e4e4', '#fcecf0'].map(color => new Color(color))
  const pollenColors = ['#f3d390', '#f7e1a4'].map(color => new Color(color))
  const stemColors = ['#718052', '#7d8955', '#66774b', '#5e7045'].map(color => new Color(color))
  const leafTints = ['#527641', '#66884b', '#78964f', '#8da65b'].map(color => new Color(color))

  for (let groupIndex = 0; groupIndex < flowerGroups.length; groupIndex++) {
    const groupPosition = flowerGroups[groupIndex]
    const stemCount = 1 + Math.floor(rand() * 4)
    stemsPerPatch.push(stemCount)
    for (let stemIndex = 0; stemIndex < stemCount; stemIndex++) {
      const stemAngle = stemIndex / stemCount * tau + rand() * 1.05
      const rootSpread = (groupIndex === 0 && stemIndex === 0 && rand() < 0.35) ? 0 : 0.06 + rand() * 0.24
      const rx = groupPosition.x + Math.cos(stemAngle) * rootSpread
      const rz = groupPosition.z + Math.sin(stemAngle) * rootSpread
      const root = new Vector3(rx, groundOffset(rx, rz) + 0.022, rz)
      const stemHeight = height * (0.44 + rand() * 0.48)
      const leanDist = height * (0.04 + rand() * 0.20)
      const leanAngle = stemAngle + (rand() - 0.5) * 1.1
      const lean = new Vector3(Math.cos(leanAngle) * leanDist, 0, Math.sin(leanAngle) * leanDist)
      const sideSway = (rand() - 0.5) * height * 0.09
      const archDroop = (0.04 + rand() * 0.11) * stemHeight
      const across = new Vector3(-Math.sin(leanAngle), 0, Math.cos(leanAngle))
      const stemCurve = t => root.clone()
        .addScaledVector(up, stemHeight * t - archDroop * Math.pow(t, 2.4))
        .addScaledVector(lean, Math.pow(t, 1.35))
        .addScaledVector(across, Math.sin(Math.PI * t) * sideSway)
      const stemColor = stemColors[Math.floor(rand() * stemColors.length)]
      const stemBatch = batch()
      const leafBatch = batch()
      addTube(stemBatch, stemCurve, t => height * (0.0068 * (1 - t) + 0.0015), profile.stemSides, profile.stemSections, stemColor, 0.24)
      const leafNodeCount = 7 + Math.floor(rand() * 4)
      for (let nodeIndex = 0; nodeIndex < leafNodeCount; nodeIndex++) {
        const t = 0.16 + (nodeIndex + 0.5) / leafNodeCount * 0.62
        const node = stemCurve(t)
        const leafAngle = stemAngle + nodeIndex * goldenAngle + rand() * 0.72
        const nodeRoot = node.clone().addScaledVector(
          new Vector3(Math.cos(leafAngle), 0, Math.sin(leafAngle)),
          height * 0.008,
        )
        const leafTint = leafTints[Math.floor(rand() * leafTints.length)]
        const leafSize = height * (0.060 + rand() * 0.035)
        if (nodeIndex % Math.min(profile.stride, 2) !== 0) continue
        addSimpleLeaf(
          stemBatch, leafBatch, nodeRoot, leafAngle,
          leafSize, leafTint, stemColor, profile,
        )
      }
      const stemGroup = new Group()
      stemGroup.name = `Stem ${stemIndex + 1} of flower group ${groupIndex + 1}`
      stemGroup.userData = { patchIndex: groupIndex, stemIndex }
      addMesh(stemGroup, stemBatch, stemMaterial, 'Tapered central stem and leaf ribs')
      addMesh(stemGroup, leafBatch, leafMaterial, 'Alternate serrated leaves')
      stems.add(stemGroup)
      stemGroups.push(stemGroup)

      const stemTop = stemCurve(1)
      const stemEndTangent = stemTop.clone().sub(stemCurve(0.92)).normalize()
      const headLength = height * (0.10 + rand() * 0.15)
      const headCurveCurl = (rand() - 0.5) * headLength * 0.35
      const headCurve = t => stemTop.clone()
        .addScaledVector(stemEndTangent, headLength * t)
        .addScaledVector(up, headLength * 0.22 * Math.sin(Math.PI * t))
        .addScaledVector(across, headCurveCurl * t * t)
      const headBatch = batch()
      const headAxisColor = new Color('#80684d')
      const headWidth = height * (0.042 + rand() * 0.026)
      addTube(headBatch, headCurve, t => height * (0.0038 * (1 - t) + 0.001), profile.stemSides,
        profile.stemSections, headAxisColor, 0.80)
      // Lower branchlets are longer and divide into more widely spaced flowers,
      // producing an open pyramidal panicle rather than a continuous flower spike.
      let florets = 0
      const branchCount = 9
      const blossom = (point, outward, index, size) => {
        const petalColor = petalColors[index % petalColors.length]
        if (lod === 'near') {
          addFloret(headBatch, point, stemEndTangent, outward, size, petalColor, pollenColors[index % 2], 0.96)
        } else {
          const tip = point.clone().addScaledVector(up, size)
          addLeafBlade(headBatch, point.clone().addScaledVector(up, -size), tip, size * 2.0,
            petalColor, 0.96, index * goldenAngle, 2)
          addLeafBlade(headBatch, point.clone().addScaledVector(up, -size), tip, size * 2.0,
            petalColor, 0.96, index * goldenAngle + Math.PI / 2, 2)
        }
        florets++
      }
      for (let branchIndex = 0; branchIndex < branchCount; branchIndex++) {
        const branchT = (branchIndex + 0.4) / branchCount
        const angle = branchIndex * goldenAngle + rand() * 0.32
        const branchLength = headWidth * Math.pow(1 - branchT, 0.9) * (0.82 + rand() * 0.34)
        const size = height * (0.009 + rand() * 0.003)
        if (branchIndex % profile.stride !== 0) continue
        const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle))
        const side = new Vector3(-radial.z, 0, radial.x)
        const from = headCurve(branchT)
        const branch = t => from.clone().addScaledVector(radial, branchLength * t)
          .addScaledVector(stemEndTangent, branchLength * (t * 0.55 + t * t * 0.3))
        if (lod !== 'far') {
          addTube(headBatch, branch, t => size * (0.18 - t * 0.12), 3, 2, headAxisColor, 0.90)
        }
        for (let flowerIndex = 0; flowerIndex < profile.flowersPerBranch; flowerIndex++) {
          const t = 1 - flowerIndex * 0.13
          const sign = flowerIndex % 2 ? -1 : 1
          const point = branch(t).addScaledVector(side, flowerIndex === 0 ? 0 : branchLength * sign * 0.22)
          blossom(point, radial, branchIndex + flowerIndex, size * (lod === 'far' ? 2.1 : lod === 'mid' ? 1.35 : 1))
        }
      }
      blossom(headCurve(1), across, 0, height * 0.011 * (lod === 'far' ? 2.1 : 1))
      const flowerHead = new Group()
      flowerHead.name = `Flower panicle ${stemIndex + 1} of flower group ${groupIndex + 1}`
      flowerHead.userData = { patchIndex: groupIndex, stemIndex, floretCount: florets }
      addMesh(flowerHead, headBatch, flowerMaterial, 'Pyramidal panicle with five-petaled florets')
      flowers.add(flowerHead)
      flowerHeads.push(flowerHead)
    }
  }

  const windTime = { value: 0 }
  materials.forEach(material => installWind(material, windTime))
  return {
    object, grass, stems, flowers, grassPatches, stemGroups, flowerHeads, windTime, height,
    counts: { grassPatches: grassLocations.length, flowerGroups: flowerGroupCount, stemsPerPatch, grassBladeCount, grassVerticesPerBlade, flowerHeads: flowerHeads.length },
    dispose() {
      geometries.forEach(item => item.dispose())
      materials.forEach(material => material.dispose())
    },
  }
}

