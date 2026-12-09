import { Frustum, Matrix4, Sphere, Vector3 } from 'three'

export function makeDeerSightline() {
  const frustum = new Frustum()
  const projection = new Matrix4()
  const body = new Sphere(new Vector3(), 2)
  return {
    update(camera) {
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    },
    visible(x, y, z) {
      body.center.set(x, y + 0.9, z)
      return frustum.intersectsSphere(body)
    },
  }
}

export function planDeerCrossing(camera, terrain, sightline, random = Math.random) {
  const eye = camera.position
  const forward = camera.getWorldDirection(new Vector3())
  const heading = Math.atan2(forward.x, forward.z)
  sightline.update(camera)
  function onDryGround({ x, z }) {
    return Math.abs(x) < terrain.width / 2 - 2 && Math.abs(z) < terrain.depth / 2 - 2 &&
      !terrain.isWater(x, z) && (terrain.sourceSlope?.(x, z) ?? 0) < 0.42
  }
  function point(angle, distance) {
    const x = eye.x + Math.sin(angle) * distance
    const z = eye.z + Math.cos(angle) * distance
    return { x, z, y: terrain.renderedGround(x, z) }
  }
  const pathIsDry = (a, b) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z))
    for (let i = 0; i <= steps; i++) {
      const t = i / Math.max(1, steps)
      const x = a.x + (b.x - a.x) * t
      const z = a.z + (b.z - a.z) * t
      const distance = Math.hypot(eye.x - x, eye.y - terrain.renderedGround(x, z), eye.z - z)
      if (distance < 10 || distance > 50 || !onDryGround({ x, z })) return false
    }
    return true
  }
  const visible = p => sightline.visible(p.x, p.y, p.z)
  function hasLineOfSight(target) {
    const steps = Math.ceil(Math.hypot(target.x - eye.x, target.z - eye.z) / 2)
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      const x = eye.x + (target.x - eye.x) * t
      const z = eye.z + (target.z - eye.z) * t
      const y = eye.y + (target.y + 0.9 - eye.y) * t
      if (terrain.renderedGround(x, z) > y) return false
    }
    return true
  }
  for (let attempt = 0; attempt < 48; attempt++) {
    const range = 15 + random() * 32
    const side = random() < 0.5 ? -1 : 1
    const middle = point(heading + (random() - 0.5) * 0.44, range)
    if (!onDryGround(middle) || !visible(middle) || !hasLineOfSight(middle)) continue
    // Search outward in angle on both sides of the real camera frustum.
    const ends = [side, -side].map(sign => {
      for (let angle = 0.3; angle < 1.6; angle += 0.10) {
        const edge = point(heading + sign * angle, range)
        if (!visible(edge) && pathIsDry(middle, edge)) return edge
      }
      return null
    })
    if (ends[0] && ends[1]) return [ends[0], middle, ends[1]]
    const edge = ends[0] ?? ends[1]
    if (edge) return [edge, middle, edge]
  }
  return null
}

