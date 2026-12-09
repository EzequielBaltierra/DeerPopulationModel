export function makeWaterDistance({ width, depth, isWater, waterways = [] }) {
  const columns = Math.ceil(width / 4)
  const rows = Math.ceil(depth / 4)
  const dx = width / columns
  const dz = depth / rows
  const diagonal = Math.hypot(dx, dz)
  const field = new Float32Array(columns * rows)
  field.fill(Infinity)
  const cellX = x => Math.floor((x + width / 2) / dx)
  const cellZ = z => Math.floor((z + depth / 2) / dz)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      if (isWater((col + 0.5) * dx - width / 2, (row + 0.5) * dz - depth / 2)) field[row * columns + col] = 0
    }
  }
  for (const line of waterways) {
    for (let i = 1; i < line.length; i++) {
      const [x, z] = line[i - 1]
      const [endX, endZ] = line[i]
      const steps = Math.max(1, Math.ceil(Math.hypot(endX - x, endZ - z) / 2))
      for (let step = 0; step <= steps; step++) {
        const col = cellX(x + (endX - x) * step / steps)
        const row = cellZ(z + (endZ - z) * step / steps)
        if (col >= 0 && col < columns && row >= 0 && row < rows) field[row * columns + col] = 0
      }
    }
  }
  for (const direction of [1, -1]) {
    const rowStart = direction === 1 ? 0 : rows - 1
    const colStart = direction === 1 ? 0 : columns - 1
    for (let row = rowStart; row >= 0 && row < rows; row += direction) {
      const previousRow = row - direction
      for (let col = colStart; col >= 0 && col < columns; col += direction) {
        const i = row * columns + col
        const previousCol = col - direction
        if (previousCol >= 0 && previousCol < columns) field[i] = Math.min(field[i], dx + field[i - direction])
        if (previousRow < 0 || previousRow >= rows) continue
        const prev = previousRow * columns + col
        field[i] = Math.min(field[i], dz + field[prev],
          col > 0 ? diagonal + field[prev - 1] : Infinity,
          col + 1 < columns ? diagonal + field[prev + 1] : Infinity)
      }
    }
  }
  return (x, z) => {
    const col = cellX(x)
    const row = cellZ(z)
    return col >= 0 && col < columns && row >= 0 && row < rows ? field[row * columns + col] : Infinity
  }
}
