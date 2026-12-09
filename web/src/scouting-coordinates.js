export function findGroundPoint(terrain, eye, direction) {
  const maxDistance = Math.hypot(terrain.width, terrain.depth) + 500
  const inside = (x, z) => Math.abs(x) <= terrain.width / 2 && Math.abs(z) <= terrain.depth / 2
  const belowGround = distance => {
    const x = eye.x + direction.x * distance
    const z = eye.z + direction.z * distance
    return eye.y + direction.y * distance <= terrain.renderedGround(x, z)
  }
  let previous = 0
  for (let distance = 1; distance <= maxDistance; distance += 4) {
    const x = eye.x + direction.x * distance
    const z = eye.z + direction.z * distance
    if (!inside(x, z)) return null
    if (belowGround(distance)) {
      let far = distance
      for (let i = 0; i < 8; i++) {
        const mid = (previous + far) / 2
        if (belowGround(mid)) far = mid
        else previous = mid
      }
      return { x: eye.x + direction.x * far, z: eye.z + direction.z * far }
    }
    previous = distance
  }
  return null
}

export function formatMapPoint(point) {
  return point ? 'X ' + Math.round(point.x) + ' · Z ' + Math.round(point.z) : 'Off terrain'
}
