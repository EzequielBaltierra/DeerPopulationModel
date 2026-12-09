// The trail camera rig rotates around the trunk to face the opening camera perspective.
import React, { Suspense, useEffect, useMemo, useState } from 'react'
import { useLoader } from '@react-three/fiber'
import { Box3, Group, RepeatWrapping, SRGBColorSpace, TextureLoader, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import cameraUrl from '../trail_cam.glb?url'
const localPine = import.meta.glob('./intro-assets/*.{obj,jpg}', {
  eager: true, query: '?url', import: 'default',
})
const pineUrl = localPine['./intro-assets/pine-trunk.obj']
const barkUrl = localPine['./intro-assets/pine-albedo.jpg']
const normalUrl = localPine['./intro-assets/pine-normal.jpg']

const pages = [
  ['view', 'View', 'Explore observation sites'],
  ['github', 'GitHub', 'Project repository'],
  ['evaluate', 'Live evaluation', 'Test deer detection'],
  ['analysis', 'Model description', 'Data, training, and results'],
]
const viewOptions = [
  ['map', 'Bird’s-eye view'],
  ['station-1', 'Station 1'],
  ['station-2', 'Station 2'],
  ['station-3', 'Station 3'],
]

const mountYaw = -1.52
const rigScale = 1.25

function rotateLocal(originX, originZ, lx, ly, lz) {
  const cos = Math.cos(mountYaw)
  const sin = Math.sin(mountYaw)
  return new Vector3(originX + lx * cos + lz * sin, ly, originZ - lx * sin + lz * cos)
}

export function introLocation(terrain) {
  const x = -158
  const z = 112
  const ground = terrain.surfaceY(x, z)
  const tx = 0.016
  const tz = -0.060
  const dy = 1.57
  const camZ = 0.295
  const camHeight = 0.33
  const camScaleX = 1.32
  const camScaleY = 1.18
  const toWorld = local => new Vector3(x + local.x * rigScale, ground + local.y * rigScale, z + local.z * rigScale)
  return {
    ground,
    rigOrigin: [x, ground, z],
    rigScale,
    trunk: { x: tx, z: tz },
    mountYaw,
    camZ,
    camHeight,
    camScaleX,
    camScaleY,
    device: toWorld(rotateLocal(tx, tz, 0, dy, camZ)),
    eye: toWorld(rotateLocal(tx, tz, -0.12, dy + 0.025, 1.08)),
    aim: toWorld(rotateLocal(tx, tz, -0.45, dy + 0.015, 0)),
  }
}

export function Device({ device, height = 0.29, scaleX = 1, scaleY = 1, screenRef }) {
  const gltf = useLoader(GLTFLoader, cameraUrl)
  const k = height / 0.29
  const pivot = useMemo(() => {
    const group = new Group()
    const model = new Group()
    model.rotation.x = Math.PI / 2
    model.add(gltf.scene.clone(true))
    group.add(model)
    const bounds = new Box3().setFromObject(model)
    const scale = height / bounds.getSize(new Vector3()).y
    model.scale.setScalar(scale)
    model.position.copy(bounds.getCenter(new Vector3()).multiplyScalar(-scale))
    group.rotation.z = -0.18
    return group
  }, [gltf, height])
  return <group position={device} scale={[scaleX, scaleY, 1]}>
    <primitive object={pivot} />
    <mesh
      ref={screenRef}
      position={[-0.003 * k, 0.081 * k, 0.0495 * k]}
      rotation={[-0.018, 0.017, 0.048]}
    >
      <planeGeometry args={[0.102 * k, 0.054 * k]} />
      <meshStandardMaterial color="#091a12" roughness={0.65} />
    </mesh>
  </group>
}

function Pine() {
  if (pineUrl && barkUrl && normalUrl) return <TexturedPine />
  return <mesh position={[0.016, 1.55, -0.06]}>
    <cylinderGeometry args={[0.14, 0.21, 3.1, 13]} />
    <meshStandardMaterial color="#43372b" roughness={0.96} flatShading />
  </mesh>
}

function TexturedPine() {
  const tree = useLoader(OBJLoader, pineUrl)
  const [bark, normal] = useLoader(TextureLoader, [barkUrl, normalUrl])
  const object = useMemo(() => {
    const model = tree.clone(true)
    bark.colorSpace = SRGBColorSpace
    bark.wrapS = bark.wrapT = normal.wrapS = normal.wrapT = RepeatWrapping
    model.traverse(item => {
      if (item.isMesh) {
        item.material = item.material.clone()
        Object.assign(item.material, { map: bark, normalMap: normal, shininess: 8 })
        item.material.color.set('#ded4bd')
      }
    })
    return model
  }, [tree, bark, normal])
  return <primitive object={object} />
}

function AssetsReady({ onReady }) {
  useEffect(() => { onReady(true) }, [onReady])
  return null
}
export function IntroObjects({ placement, onReady, screenRef }) {
  const { rigOrigin, rigScale: scale, trunk, camZ, camHeight, camScaleX, camScaleY } = placement
  const dy = 1.57
  return <group position={rigOrigin} scale={scale}>
    <Suspense fallback={null}>
      <Pine />
      <group position={[trunk.x, 0, trunk.z]} rotation={[0, placement.mountYaw, 0]}>
        <Device device={[0, dy, camZ]} height={camHeight} scaleX={camScaleX} scaleY={camScaleY} screenRef={screenRef} />
      </group>
      <AssetsReady onReady={onReady} />
    </Suspense>
    <group position={[trunk.x, 0, trunk.z]} rotation={[0, placement.mountYaw, 0]}>
      <pointLight position={[-0.15, dy + 0.35, camZ + 0.48]} color="#f6e2bd" intensity={0.34} distance={2.5} />
      <mesh position={[0, dy - 0.023, camZ - 0.065]}>
        <boxGeometry args={[0.17, 0.058, 0.09]} />
        <meshStandardMaterial color="#302d24" roughness={0.94} />
      </mesh>
    </group>
    <mesh position={[trunk.x, dy - 0.029, trunk.z]} scale={[1, 1, 0.96]}>
      <cylinderGeometry args={[0.239, 0.239, 0.038, 48, 1, true]} />
      <meshStandardMaterial color="#312e26" roughness={0.96} side={2} />
    </mesh>
  </group>
}

function TrailPagePicker({ title, description, shift, activate }) {
  return <div className="trail-options" role="group" aria-label="Project destinations">
    <button type="button" aria-label="Previous option" onClick={() => shift(-1)}>◂</button>
    <div className="trail-selection" aria-live="polite">
      <button type="button" className="trail-select" autoFocus aria-label={title} onClick={activate}>
        <strong>{title}</strong><small>{description}</small>
      </button>
    </div>
    <button type="button" aria-label="Next option" onClick={() => shift(1)}>▸</button>
  </div>
}

export function TrailDisplay({ displayRef, activate, locked }) {
  const [index, setIndex] = useState(0)
  const [viewIndex, setViewIndex] = useState(0)
  const [id, title, description] = pages[index]
  const choosingView = id === 'view'
  const destination = choosingView ? viewOptions[viewIndex][0] : id
  const shift = delta => {
    if (!locked) setIndex(value => (value + delta + pages.length) % pages.length)
  }
  const shiftView = delta => {
    if (!locked) setViewIndex(value => (value + delta + viewOptions.length) % viewOptions.length)
  }
  const pagePicker = choosingView ? <div className="trail-options" role="group" aria-label="Project destinations">
    <button type="button" aria-label="Previous option" onClick={() => shift(-1)}>◂</button>
    <div className="trail-view-picker">
      <strong>View</strong>
      <div className="trail-view-list" role="group" aria-label="View destinations">
        {viewOptions.map(([key, label], option) => <button key={key} type="button"
          className="trail-view-option" data-destination={key} aria-pressed={option === viewIndex}
          autoFocus={option === viewIndex && option === 0} onClick={() => {
            if (!locked) setViewIndex(option)
          }}>{label}</button>)}
      </div>
      <div className="trail-view-arrows">
        <button type="button" aria-label="Previous view" onClick={() => shiftView(-1)}>▲</button>
        <button type="button" aria-label="Next view" onClick={() => shiftView(1)}>▼</button>
      </div>
    </div>
    <button type="button" aria-label="Next option" onClick={() => shift(1)}>▸</button>
  </div> : <TrailPagePicker title={title} description={description} shift={shift} activate={() => activate(id)} />

  useEffect(() => {
    function onKey(event) {
      if (locked) return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
          || event.target.closest?.('input, textarea, select, [contenteditable]')) return
      if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
        event.preventDefault()
        const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
        if (choosingView && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) shiftView(delta)
        else shift(delta)
      } else if (event.key === 'Enter' || event.key === ' ') {
        if (event.repeat) return
        const button = event.target.closest?.('button')
        if (button && !button.matches('.trail-select, .trail-confirm, .trail-view-option')) return
        if (event.key === ' ' && button?.matches('.trail-view-option')) return
        event.preventDefault()
        activate(destination)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [choosingView, destination, activate, locked])

  return <div className="trail-display" ref={displayRef} aria-label="Trail camera display">
    <div className="trail-status">
      <span>WENDELL CAM</span>
      <span>{String(index + 1).padStart(2, '0')}/{String(pages.length).padStart(2, '0')}</span>
    </div>
    {pagePicker}
    <button type="button" className="trail-confirm" onClick={() => activate(destination)}>ENTER / SELECT</button>
  </div>
}
