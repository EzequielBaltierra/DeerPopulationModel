import {
  BufferGeometry, DataTexture, Float32BufferAttribute, FloatType, Group, LinearFilter, LineBasicMaterial,
  LineSegments, Mesh, NearestFilter, RedFormat, UnsignedByteType,
} from 'three'
import { makeAtmosphere } from './atmosphere.js'
import { duskSunDirection } from './lighting.js'
import { makeTerrainMaterial } from './terrain-material.js'
import { applyDistanceHaze } from './distance-haze.js'
import { makeWaterDistance } from './water-proximity.js'

async function request(url, kind, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Could not load ${url.pathname} (${response.status}).`)
  return response[kind]()
}

async function loadMaskPixels(url, signal) {
  const blob = await request(url, 'blob', signal)
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0)
  bitmap.close?.()
  return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data }
}

function standardizeWater(heights, columns, rows, maskImage, base, relief, width, depth, dx, dz) {
  if (!maskImage) return null
  const wCols = maskImage.width
  const wRows = maskImage.height
  const total = wCols * wRows
  const raw = new Uint8Array(total)
  for (let i = 0; i < total; i++) raw[i] = maskImage.data[i * 4] > 127 ? 1 : 0

  const visited = new Uint8Array(total)
  const clean = new Uint8Array(total)
  const levels = new Float32Array(total)
  levels.fill(NaN)
  const queue = new Int32Array(total)

  for (let start = 0; start < total; start++) {
    if (!raw[start] || visited[start]) continue
    let head = 0
    let tail = 0
    queue[tail++] = start
    visited[start] = 1
    while (head < tail) {
      const idx = queue[head++]
      const r = Math.floor(idx / wCols)
      const c = idx - r * wCols
      if (r > 0 && raw[idx - wCols] && !visited[idx - wCols]) { visited[idx - wCols] = 1; queue[tail++] = idx - wCols }
      if (r + 1 < wRows && raw[idx + wCols] && !visited[idx + wCols]) { visited[idx + wCols] = 1; queue[tail++] = idx + wCols }
      if (c > 0 && raw[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; queue[tail++] = idx - 1 }
      if (c + 1 < wCols && raw[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; queue[tail++] = idx + 1 }
    }
    const sample = new Float32Array(tail)
    for (let i = 0; i < tail; i++) {
      const idx = queue[i]
      const r = Math.min(rows - 1, Math.floor(idx / wCols))
      const c = Math.min(columns - 1, idx - r * wCols)
      sample[i] = heights[r * columns + c]
    }
    sample.sort()
    const level = sample[Math.floor(tail * 0.15)]
    for (let i = 0; i < tail; i++) {
      const idx = queue[i]
      const r = Math.min(rows - 1, Math.floor(idx / wCols))
      const c = Math.min(columns - 1, idx - r * wCols)
      if (heights[r * columns + c] <= level + 0.15) {
        clean[idx] = 255
        levels[idx] = level
      }
    }
  }

  for (let r = 0; r < rows; r++) {
    const r0 = Math.max(0, r - 1)
    const r1 = Math.min(wRows - 1, r)
    for (let c = 0; c < columns; c++) {
      const c0 = Math.max(0, c - 1)
      const c1 = Math.min(wCols - 1, c)
      let hits = 0
      let sumLevel = 0
      for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          const lv = levels[rr * wCols + cc]
          if (!Number.isNaN(lv)) { hits++; sumLevel += lv }
        }
      }
      if (!hits) continue
      const avgLevel = sumLevel / hits
      const vi = r * columns + c
      if (hits === (r1 - r0 + 1) * (c1 - c0 + 1) || heights[vi] <= avgLevel + 0.08) {
        heights[vi] = avgLevel
      }
    }
  }

  let dilated = new Float32Array(levels)
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(dilated)
    for (let r = 0; r < wRows; r++) {
      for (let c = 0; c < wCols; c++) {
        const idx = r * wCols + c
        if (!Number.isNaN(dilated[idx])) continue
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = r + dr
          const nc = c + dc
          if (nr >= 0 && nr < wRows && nc >= 0 && nc < wCols) {
            const lv = dilated[nr * wCols + nc]
            if (!Number.isNaN(lv)) { next[idx] = lv; break }
          }
        }
      }
    }
    dilated = next
  }

  const maskData = new Uint8Array(total)
  const levelData = new Float32Array(total)
  for (let r = 0; r < wRows; r++) {
    const dst = (wRows - 1 - r) * wCols
    const src = r * wCols
    for (let c = 0; c < wCols; c++) {
      maskData[dst + c] = clean[src + c]
      const lv = dilated[src + c]
      levelData[dst + c] = Number.isNaN(lv) ? -1e6 : (lv - base) * relief
    }
  }
  const waterMask = new DataTexture(maskData, wCols, wRows, RedFormat, UnsignedByteType)
  waterMask.magFilter = LinearFilter
  waterMask.minFilter = LinearFilter
  waterMask.needsUpdate = true

  const waterLevelMap = new DataTexture(levelData, wCols, wRows, RedFormat, FloatType)
  waterLevelMap.magFilter = NearestFilter
  waterLevelMap.minFilter = NearestFilter
  waterLevelMap.needsUpdate = true

  function equalizeDetail(data, left, top, tileCells, detailCols, detailRows) {
    for (let dr = 0; dr < detailRows; dr++) {
      const gr = top + dr * tileCells / (detailRows - 1)
      const wr = Math.min(wRows - 1, Math.max(0, Math.round(gr - 0.5)))
      for (let dc = 0; dc < detailCols; dc++) {
        const gc = left + dc * tileCells / (detailCols - 1)
        const wc = Math.min(wCols - 1, Math.max(0, Math.round(gc - 0.5)))
        const lv = levels[wr * wCols + wc]
        if (Number.isNaN(lv)) continue
        const di = dr * detailCols + dc
        if (data[di] <= lv + 0.08) data[di] = lv
      }
    }
  }

  function isWater(x, z) {
    const col = Math.min(wCols - 1, Math.max(0, Math.round((x + width / 2) / dx - 0.5)))
    const row = Math.min(wRows - 1, Math.max(0, Math.round((z + depth / 2) / dz - 0.5)))
    return clean[row * wCols + col] > 0
  }

  return { waterMask, waterLevelMap, equalizeDetail, isWater }
}

export async function loadTerrain(url, signal, { chunkSize = 0, onChunk = null } = {}) {
  const manifest = await request(url, 'json', signal)
  const { columns, rows, bounds, elevationRange } = manifest
  if (manifest.version !== 1 || manifest.heightEncoding !== 'float32-le'
      || ![columns, rows].every(value => Number.isInteger(value) && value > 1)
      || !Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)
      || bounds[2] <= bounds[0] || bounds[3] <= bounds[1]
      || !Array.isArray(elevationRange) || !elevationRange.every(Number.isFinite)
      || elevationRange.length !== 2 || !manifest.heights) {
    throw new Error('Unsupported terrain manifest.')
  }
  const resolve = name => name ? new URL(name, url) : null
  const [binary, lines, maskImage, coverImage] = await Promise.all([
    request(resolve(manifest.heights), 'arrayBuffer', signal),
    manifest.waterways ? request(resolve(manifest.waterways), 'json', signal) : [],
    manifest.surfaceWater ? loadMaskPixels(resolve(manifest.surfaceWater), signal) : null,
    manifest.vegetationNodes && manifest.landCover ? loadMaskPixels(resolve(manifest.landCover), signal) : null,
  ])
  if (binary.byteLength !== columns * rows * 4) throw new Error('Terrain height grid size is incorrect.')
  const heights = new Float32Array(binary)
  if (!heights.every(Number.isFinite)) throw new Error('Terrain heights contain missing values.')

  const [west, south, east, north] = bounds
  const [base] = elevationRange
  const width = east - west
  const depth = north - south
  const dx = width / (columns - 1)
  const dz = depth / (rows - 1)
  const relief = 2.7
  const waterData = standardizeWater(heights, columns, rows, maskImage, base, relief, width, depth, dx, dz)
  const height = (column, row) => (heights[row * columns + column] - base) * relief
  // For a fixed sun, each cell needs only one shadow cutoff height.
  const shadowSize = 256
  const shadowCutoffs = new Float32Array(shadowSize ** 2)
  const offsets = [8, 20, 40, 65, 100, 148, 212, 292, 390, 510, 660, 850, 1080, 1360, 1700]
  const sun = duskSunDirection
  for (let row = 0; row < shadowSize; row++) {
    for (let col = 0; col < shadowSize; col++) {
      const x = (col + 0.5) / shadowSize * (columns - 1)
      const z = (row + 0.5) / shadowSize * (rows - 1)
      let cutoff = -1e6
      for (const run of offsets) {
        const c = Math.round(x + run * sun.x / dx)
        const r = Math.round(z + run * sun.z / dz)
        if (c >= 0 && c < columns && r >= 0 && r < rows) {
          cutoff = Math.max(cutoff, height(c, r) - run * sun.y)
        }
      }
      shadowCutoffs[row * shadowSize + col] = cutoff
    }
  }
  const heightMap = new DataTexture(shadowCutoffs, shadowSize, shadowSize, RedFormat, FloatType)
  heightMap.needsUpdate = true
  const atmosphere = makeAtmosphere()
  const { material, contours, effects, dispose } = await makeTerrainMaterial({
    cover: resolve(manifest.landCover), coverColor: resolve(manifest.landCoverColor),
    waterMask: waterData?.waterMask, waterLevelMap: waterData?.waterLevelMap,
    ao: resolve(manifest.ambientOcclusion), base, relief, width, depth, heightMap, atmosphere,
  })
  const ground = new Group()
  const tileSize = manifest.tileCells || 250
  const overviewTiles = new Map()
  let lodX = Infinity
  let lodZ = Infinity
  let detailMesh
  let replacedTile
  let activeDetail

  const clampedHeight = (c, r) => interpolate(
    Math.min(columns - 1, Math.max(0, c)), Math.min(rows - 1, Math.max(0, r)), columns, rows, height,
  )

  function tile(left, top, right, bottom, gridWidth, gridDepth, sample, skirt = false) {
    const positions = []
    const normals = []
    const uv = []
    const indices = []
    const stepX = (right - left) / (gridWidth - 1)
    const stepZ = (bottom - top) / (gridDepth - 1)
    for (let row = 0; row < gridDepth; row++) {
      for (let col = 0; col < gridWidth; col++) {
        const column = left + col * stepX
        const globalRow = top + row * stepZ
        positions.push(column * dx - width / 2, sample(col, row), globalRow * dz - depth / 2)
        // Sample a fixed footprint in the DEM so a tile's lighting stays stable
        // when its triangle spacing changes during flight.
        const nx = (clampedHeight(column - 2, globalRow) - clampedHeight(column + 2, globalRow)) / (4 * dx)
        const nz = (clampedHeight(column, globalRow - 2) - clampedHeight(column, globalRow + 2)) / (4 * dz)
        const length = Math.hypot(nx, 1, nz)
        normals.push(nx / length, 1 / length, nz / length)
        uv.push(column / (columns - 1), 1 - globalRow / (rows - 1))
        if (col < gridWidth - 1 && row < gridDepth - 1) {
          const a = row * gridWidth + col
          indices.push(a, a + gridWidth, a + 1, a + 1, a + gridWidth, a + gridWidth + 1)
        }
      }
    }
    if (skirt) {
      // Cover joins between neighbors that sample their shared edge at different spacings.
      const edges = [
        Array.from({ length: gridWidth }, (_, i) => i),
        Array.from({ length: gridDepth }, (_, i) => i * gridWidth + gridWidth - 1),
        Array.from({ length: gridWidth }, (_, i) => gridWidth * gridDepth - 1 - i),
        Array.from({ length: gridDepth }, (_, i) => (gridDepth - 1 - i) * gridWidth),
      ]
      for (const edge of edges) {
        const firstSkirt = positions.length / 3
        for (const index of edge) {
          const i = index * 3
          positions.push(positions[i], positions[i + 1] - 22, positions[i + 2])
          normals.push(normals[i], normals[i + 1], normals[i + 2])
          uv.push(uv[index * 2], uv[index * 2 + 1])
        }
        for (let i = 0; i + 1 < edge.length; i++) {
          indices.push(edge[i], edge[i + 1], firstSkirt + i,
            edge[i + 1], firstSkirt + i + 1, firstSkirt + i)
        }
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setIndex(indices)
    return new Mesh(geometry, material)
  }

  function overviewTile(region, stride) {
    const { left, top, right, bottom } = region
    const gridWidth = Math.ceil((right - left) / stride) + 1
    const gridDepth = Math.ceil((bottom - top) / stride) + 1
    return tile(left, top, right, bottom, gridWidth, gridDepth,
      (col, row) => clampedHeight(left + col * (right - left) / (gridWidth - 1),
        top + row * (bottom - top) / (gridDepth - 1)), true)
  }

  const tileCols = Math.ceil((columns - 1) / tileSize)
  const tileRows = Math.ceil((rows - 1) / tileSize)
  const totalTiles = tileCols * tileRows
  onChunk?.({ loaded: 0, total: totalTiles })
  const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 0))
  const disposePartial = () => {
    ground.children.forEach(mesh => mesh.geometry.dispose())
    heightMap.dispose()
    atmosphere.dispose()
    dispose()
  }

  let builtTiles = 0
  for (let top = 0; top < rows - 1; top += tileSize) {
    for (let left = 0; left < columns - 1; left += tileSize) {
      if (signal?.aborted) {
        disposePartial()
        throw new DOMException('Terrain preload aborted.', 'AbortError')
      }
      const right = Math.min(columns - 1, left + tileSize)
      const bottom = Math.min(rows - 1, top + tileSize)
      const region = { left, top, right, bottom, stride: 4 }
      region.mesh = overviewTile(region, region.stride)
      overviewTiles.set(`${left / tileSize},${top / tileSize}`, region)
      ground.add(region.mesh)
      builtTiles++
      if (chunkSize > 0 && (builtTiles % chunkSize === 0 || builtTiles === totalTiles)) {
        onChunk?.({ loaded: builtTiles, total: totalTiles })
        if (builtTiles < totalTiles) await yieldFrame()
      }
    }
  }
  if (!chunkSize) onChunk?.({ loaded: totalTiles, total: totalTiles })

  function updateLod(position) {
    if (Math.hypot(position.x - lodX, position.z - lodZ) < 24) return
    lodX = position.x
    lodZ = position.z
    for (const region of overviewTiles.values()) {
      const x = Math.max(region.left * dx - width / 2 - lodX, lodX - region.right * dx + width / 2, 0)
      const z = Math.max(region.top * dz - depth / 2 - lodZ, lodZ - region.bottom * dz + depth / 2, 0)
      const distance = Math.hypot(x, z)
      const stride = distance < (region.stride === 1 ? 220 : 180) ? 1
        : distance < (region.stride <= 2 ? 500 : 450) ? 2 : 4
      if (stride === region.stride || region === replacedTile) continue
      const mesh = overviewTile(region, stride)
      ground.remove(region.mesh)
      region.mesh.geometry.dispose()
      region.mesh = mesh
      region.stride = stride
      ground.add(mesh)
    }
  }

  async function focusDetail(site, signal) {
    if (detailMesh) {
      ground.remove(detailMesh)
      detailMesh.geometry.dispose()
      replacedTile.mesh.visible = true
      lodX = Infinity
      detailMesh = null
      activeDetail = null
      replacedTile = null
    }
    if (!site) return
    const column = Math.floor((site.x + width / 2) / (dx * tileSize))
    const row = Math.floor((site.z + depth / 2) / (dz * tileSize))
    const key = `${column},${row}`
    const detail = manifest.detail?.[key]
    if (!detail) return
    const data = new Float32Array(await request(resolve(detail.heights), 'arrayBuffer', signal))
    if (signal.aborted) return
    if (data.length !== detail.columns * detail.rows || !data.every(Number.isFinite)) {
      throw new Error('Invalid close-up elevation tile.')
    }
    const left = column * tileSize
    const top = row * tileSize
    waterData?.equalizeDetail(data, left, top, tileSize, detail.columns, detail.rows)
    const sample = (col, r) => (data[r * detail.columns + col] - base) * relief
    activeDetail = { ...detail, left, top, sample }
    detailMesh = tile(left, top, left + tileSize, top + tileSize, detail.columns, detail.rows, sample)
    replacedTile = overviewTiles.get(key)
    replacedTile.mesh.visible = false
    ground.add(detailMesh)
  }

  function interpolate(u, v, gridWidth, gridDepth, sample) {
    const col = Math.min(gridWidth - 2, Math.floor(u))
    const row = Math.min(gridDepth - 2, Math.floor(v))
    const s = u - col
    const t = v - row
    const a = sample(col, row)
    const b = sample(col, row + 1)
    const c = sample(col + 1, row + 1)
    const d = sample(col + 1, row)
    return s + t <= 1 ? a + s * (d - a) + t * (b - a) : c + (1 - s) * (b - c) + (1 - t) * (d - c)
  }

  function surfaceY(x, z, useDetail = true) {
    const u = Math.min(columns - 1, Math.max(0, (x + width / 2) / dx))
    const v = Math.min(rows - 1, Math.max(0, (z + depth / 2) / dz))
    if (useDetail && activeDetail) {
      const { left, top, columns: detailCols, rows: detailRows, sample } = activeDetail
      if (u >= left && u <= left + tileSize && v >= top && v <= top + tileSize) {
        return interpolate((u - left) * (detailCols - 1) / tileSize,
          (v - top) * (detailRows - 1) / tileSize, detailCols, detailRows, sample)
      }
    }
    return interpolate(u, v, columns, rows, height)
  }

  function habitatAt(x, z) {
    if (!coverImage || x < -width / 2 || x >= width / 2 || z < -depth / 2 || z >= depth / 2
        || waterData?.isWater(x, z)) return 0
    const col = Math.floor((x / width + 0.5) * coverImage.width)
    const row = Math.floor((z / depth + 0.5) * coverImage.height)
    return coverImage.data[(row * coverImage.width + col) * 4]
  }

  function sourceSlope(x, z) {
    return Math.hypot(
      (surfaceY(x + dx, z, false) - surfaceY(x - dx, z, false)) / (2 * dx),
      (surfaceY(x, z + dz, false) - surfaceY(x, z - dz, false)) / (2 * dz),
    ) / relief
  }

  function renderedGround(x, z) {
    const u = Math.min(columns - 1, Math.max(0, (x + width / 2) / dx))
    const v = Math.min(rows - 1, Math.max(0, (z + depth / 2) / dz))
    const region = overviewTiles.get(
      Math.floor(Math.min(u, columns - 2) / tileSize) + ',' + Math.floor(Math.min(v, rows - 2) / tileSize),
    )
    if (region === replacedTile || region.stride === 1) return surfaceY(x, z)
    const { left, top, right, bottom, stride } = region
    const w = Math.ceil((right - left) / stride) + 1
    const d = Math.ceil((bottom - top) / stride) + 1
    return interpolate((u - left) * (w - 1) / (right - left), (v - top) * (d - 1) / (bottom - top), w, d,
      (col, row) => clampedHeight(left + col * (right - left) / (w - 1), top + row * (bottom - top) / (d - 1)))
  }

  const segments = []
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [e0, n0] = line[i - 1]
      const [e1, n1] = line[i]
      const steps = Math.max(1, Math.ceil(Math.hypot(e1 - e0, n1 - n0) / Math.min(dx, dz)))
      for (let step = 0; step < steps; step++) {
        for (const t of [step / steps, (step + 1) / steps]) {
          const x = e0 + (e1 - e0) * t - (west + east) / 2
          const z = (south + north) / 2 - n0 - (n1 - n0) * t
          segments.push(x, surfaceY(x, z) + 0.7, z)
        }
      }
    }
  }
  const streamGeometry = new BufferGeometry()
  streamGeometry.setAttribute('position', new Float32BufferAttribute(segments, 3))
  const streamMaterial = new LineBasicMaterial({ color: '#5bd3f2' })
  applyDistanceHaze(streamMaterial, effects.haze)
  const waterways = new LineSegments(streamGeometry, streamMaterial)

  const isWater = waterData ? waterData.isWater : () => false
  const waterDistance = manifest.vegetationNodes ? makeWaterDistance({
    width, depth, isWater,
    waterways: lines.map(line => line.map(([easting, northing]) =>
      [easting - (west + east) / 2, (south + north) / 2 - northing])),
  }) : () => Infinity

  return {
    manifest, width, depth, relief, ground, atmosphere, contours, effects, waterways, surfaceY, isWater, waterDistance, focusDetail, updateLod, resolve, habitatAt, sourceSlope, renderedGround, detailVersion: () => activeDetail, regionStride: key => overviewTiles.get(key)?.stride,
    dispose() {
      ground.children.forEach(mesh => mesh.geometry.dispose())
      streamGeometry.dispose()
      streamMaterial.dispose()
      heightMap.dispose()
      atmosphere.dispose()
      dispose()
    },
  }
}














