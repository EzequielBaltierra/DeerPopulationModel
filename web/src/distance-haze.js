import { duskSunDirection } from './lighting.js'

export const hazeNear = 500
export const hazeFar = 1500

export const distanceHazeAmount = `smoothstep(${hazeNear.toFixed(1)}, ${hazeFar.toFixed(1)}, DISTANCE)`

// View-space vector length is the actual eye-to-fragment distance, including for
// instanced plants and off-center fragments. The sky itself stays behind the haze.
export function applyDistanceHaze(material, enabled, foliageFill = 0) {
  const compile = material.onBeforeCompile
  const previousKey = material.customProgramCacheKey()
  material.customProgramCacheKey = () => previousKey + '|distanceHaze|' + foliageFill
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms.distanceHazeEnabled = enabled
    shader.uniforms.hazeSunDirection = { value: duskSunDirection }
    shader.vertexShader = 'varying vec3 hazeViewPosition;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nhazeViewPosition = mvPosition.xyz;',
    )
    shader.fragmentShader = `uniform float distanceHazeEnabled;
uniform vec3 hazeSunDirection;
varying vec3 hazeViewPosition;
${shader.fragmentShader}`.replace('#include <tonemapping_fragment>', `
${foliageFill ? `gl_FragColor.rgb += diffuseColor.rgb * ${foliageFill.toFixed(3)};` : ''}
if (distanceHazeEnabled > 0.5) {
  float hazeDistance = length(hazeViewPosition);
  float rangeHaze = ${distanceHazeAmount.replace('DISTANCE', 'hazeDistance')};
  vec3 sunInView = mat3(viewMatrix) * hazeSunDirection;
  float towardSun = pow(max(dot(hazeViewPosition / max(hazeDistance, 0.01), sunInView), 0.0), 5.0);
  vec3 air = mix(vec3(0.32, 0.32, 0.49), vec3(0.69, 0.44, 0.37), towardSun);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, air, rangeHaze);
}
#include <tonemapping_fragment>`)
  }
}
