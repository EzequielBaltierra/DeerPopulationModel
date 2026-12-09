import { DirectionalLight, HemisphereLight, Vector3 } from 'three'

export const duskSunDirection = new Vector3(0.32, 0.145, -0.88).normalize()

export function makeLighting() {
  const sky = new HemisphereLight('#aebce8', '#66566a', 1.5)
  const sun = new DirectionalLight('#ffc28a', 1.55)
  sun.position.copy(duskSunDirection).multiplyScalar(1000)
  return [sky, sun]
}
