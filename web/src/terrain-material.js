import { DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, NearestFilter, RedFormat, TextureLoader, Vector2 } from 'three'
import { cloudLighting } from './atmosphere.js'
import { applyDistanceHaze, distanceHazeAmount } from './distance-haze.js'

function terrainTexture(url, filtered = false) {
  if (!url) {
    const empty = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
    empty.needsUpdate = true
    return Promise.resolve(empty)
  }
  return new TextureLoader().loadAsync(url).then(texture => {
    texture.magFilter = filtered ? LinearFilter : NearestFilter
    texture.minFilter = filtered ? LinearMipmapLinearFilter : NearestFilter
    texture.generateMipmaps = filtered
    return texture
  })
}

export async function makeTerrainMaterial({ cover: coverUrl, coverColor, waterMask, waterLevelMap, ao: aoUrl, base, relief, width, depth, heightMap, atmosphere }) {
  const [cover, ao] = await Promise.all([
    terrainTexture(coverColor || coverUrl, Boolean(coverColor)),
    terrainTexture(aoUrl, true),
  ])
  const ownedWater = !waterMask
  const water = waterMask || (() => {
    const empty = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
    empty.needsUpdate = true
    return empty
  })()
  const ownedWaterLevel = !waterLevelMap
  const waterLevels = waterLevelMap || (() => {
    const empty = new DataTexture(new Float32Array([-1e6]), 1, 1, RedFormat, FloatType)
    empty.magFilter = NearestFilter
    empty.minFilter = NearestFilter
    empty.needsUpdate = true
    return empty
  })()
  const effects = { ao: { value: 0 }, haze: { value: 0 }, shafts: { value: 0 }, waterTime: { value: 0 } }

  const contours = { value: 0 }
  const material = new MeshStandardMaterial({ roughness: 0.94 })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, atmosphere.uniforms, {
      coverMask: { value: cover }, blendedCover: { value: Number(Boolean(coverColor)) },
      waterMask: { value: water }, waterLevelMap: { value: waterLevels }, 
      contoursOn: contours, elevationBase: { value: base }, relief: { value: relief },
      aoMask: { value: ao }, aoEnabled: effects.ao, hasAo: { value: Number(Boolean(aoUrl)) },
      hazeEnabled: effects.haze, shaftsEnabled: effects.shafts, waterTime: effects.waterTime,
      heightMap: { value: heightMap }, terrainSpan: { value: new Vector2(width, depth) },
    })
    shader.vertexShader = `varying vec2 gisUv;
varying vec3 terrainPosition;
varying float terrainSlope;
${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
gisUv = uv;
terrainPosition = position;
terrainSlope = 1.0 - normal.y;`)
    shader.fragmentShader = `uniform sampler2D coverMask;
uniform sampler2D waterMask;
uniform sampler2D waterLevelMap;
uniform float blendedCover;

uniform float contoursOn;
uniform float elevationBase;
uniform float relief;
uniform sampler2D aoMask;
uniform sampler2D heightMap;
uniform vec2 terrainSpan;
uniform float aoEnabled;
uniform float hasAo;
uniform float hazeEnabled;
uniform float shaftsEnabled;
uniform float waterTime;
${cloudLighting}

float sunVisibility(vec3 point) {
  vec2 mapUV = point.xz / terrainSpan + 0.5;
  float center = texture2D(heightMap, mapUV).r;
  vec2 spread = 2.8 / terrainSpan;
  float penumbra = smoothstep(-7.0, 8.5, point.y - center) * 0.5;
  penumbra += 0.25 * smoothstep(-7.0, 8.5, point.y - texture2D(heightMap, mapUV + spread).r);
  penumbra += 0.25 * smoothstep(-7.0, 8.5, point.y - texture2D(heightMap, mapUV - spread).r);
  return penumbra;
}
vec2 waveGradient(vec2 point, vec2 direction, float amplitude, float phase) {
  float angle = dot(point, direction) + phase;
  float filterWeight = 1.0 - smoothstep(0.28, 1.45, fwidth(angle));
  return direction * (amplitude * filterWeight * cos(angle));
}
varying vec2 gisUv;
varying vec3 terrainPosition;
varying float terrainSlope;
${shader.fragmentShader}`.replace('#include <color_fragment>', `#include <color_fragment>
vec3 coverSample = texture2D(coverMask, gisUv).rgb;
float cls = floor(coverSample.r * 255.0 + 0.5);
vec3 soil = vec3(0.24, 0.32, 0.16);
if (cls == 1.0) soil = vec3(0.09, 0.18, 0.095);
if (cls == 2.0) soil = vec3(0.17, 0.26, 0.105);
if (cls == 3.0) soil = vec3(0.36, 0.38, 0.18);
if (cls == 4.0) soil = vec3(0.14, 0.23, 0.15);
if (cls == 5.0) soil = vec3(0.31, 0.27, 0.19);
soil = mix(soil, coverSample, blendedCover);
float slope = smoothstep(0.035, 0.22, terrainSlope);
soil = mix(soil, vec3(0.32, 0.29, 0.22), slope * 0.65);
vec2 groundMeters = terrainPosition.xz;
float range = distance(cameraPosition, terrainPosition);
float waterSample = texture2D(waterMask, gisUv).r;
float waterLevelY = texture2D(waterLevelMap, gisUv).r;
float heightGate = waterLevelY > -1e5 ? 1.0 - smoothstep(0.04, 0.30, terrainPosition.y - waterLevelY) : 1.0;
float water = smoothstep(0.20, 0.65, waterSample) * heightGate;
vec3 landSoil = soil * (0.92 + clamp(terrainPosition.y / (160.0 * relief), 0.0, 1.0) * 0.14);
vec3 waterSoil = soil;
if (water > 0.01) {
  float grazing = 1.0 - abs(normalize(cameraPosition - terrainPosition).y);
  waterSoil = mix(vec3(0.023, 0.098, 0.128), vec3(0.083, 0.17, 0.23), pow(grazing, 4.0));
}
soil = mix(landSoil, waterSoil, water);
float waterDetail = 1.0 - smoothstep(18.0, 180.0, range);
float band = (terrainPosition.y / relief + elevationBase) / 10.0;
float lineDistance = abs(fract(band + 0.5) - 0.5);
float aa = max(fwidth(band), 0.012);
float line = (1.0 - smoothstep(aa * 0.22, aa * 1.16, lineDistance))
  * (1.0 - smoothstep(0.14, 0.48, aa));
diffuseColor.rgb *= mix(soil, soil * 0.38, line * contoursOn * (1.0 - water));`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(mix(0.99, 0.91, slope),
                      mix(0.58, 0.42, waterDetail), water);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec2 waves = vec2(0.0);
if (water > 0.01 && waterDetail > 0.0) {
  float swellPhase = -1.24 * waterTime + 0.6 * sin(dot(groundMeters, vec2(0.18, -0.31)) + 0.38 * waterTime);
  float chop = 1.0 - smoothstep(8.0, 62.0, range);
  waves = waveGradient(groundMeters, vec2(1.38, 0.71), 0.047, swellPhase)
        + waveGradient(groundMeters, vec2(-0.62, 1.82), 0.028, 1.2 - 1.87 * waterTime)
        + waveGradient(groundMeters, vec2(0.47, -0.36), 0.031, 2.1 + 0.65 * waterTime)
        + chop * waveGradient(groundMeters, vec2(3.6, -2.1), 0.011, 3.1 - 2.7 * waterTime)
        + chop * waveGradient(groundMeters, vec2(-2.2, -3.0), 0.007, 0.9 + 2.1 * waterTime);
  waves *= waterDetail;
}
vec3 waterSurfaceNormal = normalize(vec3(-waves.x, 1.0, -waves.y));
vec3 waterNormal = normalize(mat3(viewMatrix) * waterSurfaceNormal);
normal = mix(normal, waterNormal, water);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
float terrainAo = texture2D(aoMask, gisUv).r;
float cloudLight = cloudSunlight(terrainPosition);
float directSun = cloudLight * mix(0.35, 1.0, sunVisibility(terrainPosition + vec3(0.0, 2.0, 0.0)));
reflectedLight.directDiffuse *= directSun;
reflectedLight.directSpecular *= directSun;
reflectedLight.indirectDiffuse *= mix(1.0, mix(0.48, 1.0, terrainAo), aoEnabled * hasAo);`)
      .replace('#include <opaque_fragment>', `if (water > 0.01) {
  vec3 towardEye = normalize(cameraPosition - terrainPosition);
  vec3 reflected = reflect(-towardEye, waterSurfaceNormal);
  float fresnel = 0.02 + 0.75 * pow(1.0 - max(dot(towardEye, waterSurfaceNormal), 0.0), 5.0);
  float glow = pow(max(dot(reflected, skySun), 0.0), 16.0);
  vec3 waterSky = mix(vec3(0.13, 0.18, 0.30), vec3(0.75, 0.36, 0.21), glow);
  outgoingLight = mix(outgoingLight, waterSky, fresnel * 0.55 * water);
}
if (hazeEnabled > 0.5 && shaftsEnabled > 0.5 && distance(cameraPosition, terrainPosition) > 500.0) {
  vec3 direction = normalize(cameraPosition - terrainPosition);
  float pathLength = min(distance(cameraPosition, terrainPosition), 650.0);
  float opticalDepth = 0.0;
  float sunlight = 0.0;
  for (int i = 0; i < 4; ++i) {
    vec3 point = terrainPosition + direction * ((float(i) + 0.45) * pathLength / 4.0);
    float density = exp(-max(point.y - 28.0, 0.0) / 110.0);
    opticalDepth += density;
    sunlight += density * sunVisibility(point + vec3(0.0, 3.0, 0.0));
  }
  float shaft = sunlight / max(opticalDepth, 0.001);
  float shaftFade = ${distanceHazeAmount.replace('DISTANCE', 'distance(cameraPosition, terrainPosition)')};
  outgoingLight += shaft * cloudLight * shaftFade * vec3(0.27, 0.15, 0.085);
}
#include <opaque_fragment>`)
  }
  applyDistanceHaze(material, effects.haze)
  return { material, contours, effects, dispose() { cover.dispose(); water.dispose(); waterLevels.dispose(); ao.dispose(); material.dispose() } }
}












