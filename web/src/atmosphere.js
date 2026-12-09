// Original Three.js implementation. Visual references are credited in web/README.md.
import {
  BackSide, Data3DTexture, DataTexture, LinearFilter, Mesh, RedFormat,
  RepeatWrapping, ShaderMaterial, SphereGeometry, Vector2,
} from 'three'

import { duskSunDirection } from './lighting.js'
const cloudBase = 485
const cloudDepth = 255

// Periodic value noise packs the weather field and detail into two small local textures.
function bake(size, depth, frequency, sample) {
  const data = new Uint8Array(size * size * depth)
  function lattice(x, y, z, period) {
    const wrap = i => (i % period + period) % period
    let seed = Math.imul(wrap(x) + 53, 1597334677)
      ^ Math.imul(wrap(y) + 101, 3812015801) ^ Math.imul(wrap(z) + 211, 2798796415)
    seed = Math.imul(seed ^ (seed >>> 16), 2246822519)
    return ((seed ^ (seed >>> 13)) >>> 0) / 4294967295
  }
  function noise(x, y, z, period) {
    const a = Math.floor(x * period)
    const b = Math.floor(y * period)
    const c = Math.floor(z * period)
    const smooth = n => n * n * (3 - 2 * n)
    const u = smooth(x * period - a)
    const v = smooth(y * period - b)
    const w = smooth(z * period - c)
    const mix = (p, q, t) => p + (q - p) * t
    return mix(
      mix(mix(lattice(a,b,c,period), lattice(a+1,b,c,period), u),
        mix(lattice(a,b+1,c,period), lattice(a+1,b+1,c,period), u), v),
      mix(mix(lattice(a,b,c+1,period), lattice(a+1,b,c+1,period), u),
        mix(lattice(a,b+1,c+1,period), lattice(a+1,b+1,c+1,period), u), v),
      w,
    )
  }
  for (let z = 0; z < depth; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const f = (octave, offset = 0) => noise((x + 0.5) / size, (y + 0.5) / size, (z + 0.5) / depth + offset,
      frequency * octave)
    data[(z * size + y) * size + x] = Math.round(255 * sample(f))
  }
  const texture = depth > 1 ? new Data3DTexture(data, size, size, depth) : new DataTexture(data, size, size)
  texture.format = RedFormat
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

export const cloudLighting = `
uniform sampler2D skyWeather;
uniform vec2 cloudOffset;
uniform float cloudsEnabled;
uniform vec3 skySun;
uniform float cloudBase;

float weatherAt(vec2 point) {
  return texture2D(skyWeather, (point - cloudOffset) / 3750.0 + vec2(0.21, 0.63)).r;
}

float cloudSunlight(vec3 point) {
  if (cloudsEnabled < 0.5) return 1.0;
  float distanceToCloud = max(0.0, cloudBase + 105.0 - point.y) / skySun.y;
  float weather = weatherAt(point.xz + skySun.xz * distanceToCloud);
  return 1.0 - 0.38 * smoothstep(0.45, 0.73, weather);
}`

export function makeAtmosphere() {
  const weather = bake(96, 1, 5, f => 0.72 * f(1) + 0.2 * f(2, .31) + 0.08 * f(4, .57))
  const detail = bake(36, 36, 3, f => 0.64 * f(1) + 0.25 * f(2) + 0.11 * f(4))
  const uniforms = {
    skyWeather: { value: weather }, cloudDetail: { value: detail },
    cloudOffset: { value: new Vector2() }, cloudsEnabled: { value: 1 },
    skySun: { value: duskSunDirection }, cloudBase: { value: cloudBase }, cloudDepth: { value: cloudDepth },
  }
  const material = new ShaderMaterial({
    uniforms, side: BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 worldPoint;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPoint, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 worldPoint;
      precision highp sampler3D;
      uniform sampler3D cloudDetail;
      uniform float cloudDepth;
      ${cloudLighting}

      float cloudDensity(vec3 p) {
        float h = (p.y - cloudBase) / cloudDepth;
        float envelope = smoothstep(0.0, 0.19, h) * (1.0 - smoothstep(0.59, 1.0, h));
        float weather = weatherAt(p.xz);
        float erosion = texture(cloudDetail, vec3((p.xz - cloudOffset) / 515.0, h * 0.76)).r;
        return smoothstep(0.48, 0.67, weather + (erosion - 0.48) * 0.54) * envelope;
      }

      void main() {
        vec3 ray = normalize(worldPoint - cameraPosition);
        float up = max(ray.y, 0.0);
        float sunAngle = max(dot(ray, skySun), 0.0);
        float sunward = pow(max(0.0, dot(normalize(ray.xz + vec2(0.0001)), normalize(skySun.xz))), 4.0);
        vec3 horizon = mix(vec3(0.32, 0.32, 0.49), vec3(0.82, 0.42, 0.29), sunward);
        vec3 zenith = vec3(0.039, 0.083, 0.22);
        float haze = pow(1.0 - up, 5.0);
        vec3 sky = mix(horizon, zenith, pow(up, 0.53));
        float wisps = weatherAt(ray.xz / (0.37 + 0.23 * up) * 960.0 + vec2(1390.0, 510.0));
        sky += vec3(0.14, 0.09, 0.14) * smoothstep(0.52, 0.8, wisps) * (0.36 + 0.64 * haze);
        sky += vec3(0.82, 0.45, 0.22) * (0.16 * pow(sunAngle, 9.0) + 0.57 * pow(sunAngle, 88.0));
        sky += vec3(1.75, 1.02, 0.52) * smoothstep(0.99945, 0.99987, sunAngle);

        if (cloudsEnabled > 0.5 && ray.y > 0.025) {
          float nearT = max(0.0, (cloudBase - cameraPosition.y) / ray.y);
          float farT = min(8500.0, (cloudBase + cloudDepth - cameraPosition.y) / ray.y);
          float stepLength = (farT - nearT) / 22.0;
          if (stepLength > 0.0) {
            vec3 scattered = vec3(0.0);
            float remaining = 1.0;
            for (int i = 0; i < 22; i++) {
              vec3 point = cameraPosition + ray * (nearT + (float(i) + 0.5) * stepLength);
              float density = cloudDensity(point);
              if (density > 0.014) {
                float shading = 0.58 * cloudDensity(point + skySun * 67.0)
                  + 0.42 * cloudDensity(point + skySun * 154.0);
                float sunlight = exp(-3.1 * shading);
                float opacity = 1.0 - exp(-density * stepLength * 0.010);
                vec3 cloudColor = mix(vec3(0.16, 0.21, 0.37), vec3(0.32, 0.22, 0.33), sunward)
                  + sunlight * mix(vec3(0.51, 0.49, 0.60), vec3(1.01, 0.61, 0.43), sunward);
                scattered += remaining * opacity * cloudColor;
                remaining *= 1.0 - opacity;
                if (remaining < 0.02) break;
              }
            }
            vec3 covered = sky * remaining + scattered;
            sky = mix(sky, covered, smoothstep(0.025, 0.105, ray.y));
          }
        }
        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(new SphereGeometry(9800, 24, 14), material)
  mesh.renderOrder = 100
  mesh.frustumCulled = false
  return {
    mesh, uniforms,
    dispose() { detail.dispose(); weather.dispose(); mesh.geometry.dispose(); material.dispose() },
  }
}



