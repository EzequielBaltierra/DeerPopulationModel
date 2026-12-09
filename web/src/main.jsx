// Viewer implementation developed with OpenAI Codex assistance.
import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas, useThree } from '@react-three/fiber'
import { MapDashboard } from './dashboard.jsx'
import { CameraController } from './camera-controller.jsx'
import { DeerHerd, StationDeer } from './deer.jsx'
import { StationObjects } from './station-scene.jsx'
import { Vegetation } from './vegetation.jsx'
import { StationTimeline, stations } from './stations.jsx'
import { StationMagnet } from './station-magnet.jsx'
import { introLocation, IntroObjects, TrailDisplay } from './intro.jsx'
import { ModelPanel, projectUrl } from './model-panels.jsx'
import { InitialLoading, MenuTransition, useMenuTransition } from './menu-transition.jsx'
import { Attributions } from './attributions.jsx'
import { makeLighting } from './lighting.js'
import { loadTerrain } from './terrain.js'
import { createPilotBirch, pilotBirchHeight } from './procedural-birch-pilot.js'
import './styles.css'

const lights = makeLighting()
const pageUrl = new URL(window.location.href)
const pilotPlot = { x: 120, z: 100, model: 'birch-pilot', height: pilotBirchHeight }
const aerialMapView = { x: 264, z: -270, clearance: 132.3, aimX: -84, aimZ: 292 }
const scoutingFlight = pageUrl.searchParams.has('scout')
const defaultManifest = new URL('./terrain/wendell/manifest.json', pageUrl)
const manifestUrl = new URL(pageUrl.searchParams.get('terrain') || defaultManifest, pageUrl)

function KeybindHint({ scouting, allowFlight }) {
  const rows = [
      ['`', 'Dev menu'],
      ['1–6', 'Layers'],
      ['P', 'Spectator'],
      ['H', 'Birch pilot'],
      ...(allowFlight ? [['WASD / Arrows', 'Fly'], ['Q / E', 'Down / Up'], ['Shift', 'Boost']] : []),
      [allowFlight ? 'IJKL' : 'Arrows / IJKL', 'Look'],
      ['Esc', 'Home'],
  ]
  return <aside className="keybind-hint" aria-label="Map shortcuts and coordinates">
    <table aria-label="Keybinds">
    <tbody>
      {rows.map(([keys, action]) => <tr key={keys}>
        <th>{keys}</th>
        <td>{action}</td>
      </tr>)}
    </tbody>
    </table>
    <div className="scouting-coordinates" ref={scouting} aria-label="Local map coordinates in meters" />
  </aside>
}

function BirchPilot({ terrain }) {
  const model = useMemo(() => createPilotBirch(), [])
  useEffect(() => () => model.dispose(), [model])
  const y = terrain.renderedGround(pilotPlot.x, pilotPlot.z)
  return <group position={[pilotPlot.x, y - 0.02, pilotPlot.z]}>
    <primitive object={model.object} />
  </group>
}

function TerrainScene({ terrain, pilot, spectator, fixedView, scouting, contours, streams, station, pins, ao, haze, shafts, clouds, resetView, opening, placement, displayRef, onIntroReady, showDisplay, onMapReady }) {
  const { invalidate } = useThree()
  const screenRef = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    terrain.focusDetail(station, controller.signal).then(invalidate).catch(error => {
      if (!controller.signal.aborted) console.warn(error)
    })
    return () => controller.abort()
  }, [terrain, station, invalidate])

  useEffect(() => {
    const water = Boolean(terrain.manifest.surfaceWater)
    if (opening || (!clouds && !water)) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const step = water ? 1000 / 24 : 125
    let previous = performance.now()
    let cloudElapsed = 0
    const clock = window.setInterval(() => {
      const now = performance.now()
      const seconds = Math.min((now - previous) / 1000, 0.10)
      previous = now
      if (document.hidden || reducedMotion.matches) return
      if (water) terrain.effects.waterTime.value += seconds
      if (clouds) {
        cloudElapsed += seconds
        if (cloudElapsed >= 0.12) {
          const wind = terrain.atmosphere.uniforms.cloudOffset.value
          wind.x += cloudElapsed * 3.36
          wind.y += cloudElapsed * 1.2
          cloudElapsed = 0
        }
      }
      invalidate()
    }, step)
    return () => window.clearInterval(clock)
  }, [terrain, clouds, opening, invalidate])

  useLayoutEffect(() => {
    terrain.atmosphere.uniforms.cloudsEnabled.value = Number(clouds)
    terrain.contours.value = Number(contours)
    terrain.waterways.visible = streams
    terrain.effects.ao.value = Number(ao)
    terrain.effects.haze.value = Number(haze)
    terrain.effects.shafts.value = Number(shafts)
    invalidate()
  }, [terrain, contours, streams, ao, haze, shafts, clouds, invalidate])

  useEffect(() => {
    if (!showDisplay) return
    invalidate()
    const frame = requestAnimationFrame(() => invalidate())
    return () => cancelAnimationFrame(frame)
  }, [showDisplay, invalidate])

  return <>
    <CameraController terrain={terrain} preview={pilot ? pilotPlot : null} spectator={spectator} fixedView={fixedView} scouting={scouting} station={station} pins={pins} resetView={resetView} opening={opening} placement={placement} displayRef={displayRef} screenRef={screenRef} onMapReady={onMapReady} />
    {lights.map(light => <primitive key={light.uuid} object={light} />)}
    {placement && <IntroObjects placement={placement} onReady={onIntroReady} screenRef={screenRef} />}
    {placement && stations.filter(site => site.persistent || site === station).map(site =>
      <StationObjects key={site.id} terrain={terrain} station={site} active={site === station} />)}
    {!pilot && terrain.manifest.vegetationNodes && <Vegetation terrain={terrain} entrance={placement} station={station} />}
    {pilot && <BirchPilot terrain={terrain} />}
    {!opening && !pilot && <Suspense fallback={null}>{station ? <StationDeer key={station.id} terrain={terrain} /> : <DeerHerd terrain={terrain} />}</Suspense>}
    <primitive object={terrain.ground} />
    <primitive object={terrain.atmosphere.mesh} />
    <primitive object={terrain.waterways} />
  </>
}

function App() {
  const [terrain, setTerrain] = useState(null)
  const [error, setError] = useState('')
  const [contours, setContours] = useState(false)
  const [streams, setStreams] = useState(false)
  const [station, selectStation] = useState(null)
  const [resetView, setResetView] = useState(0)
  const [spectator, setSpectator] = useState(scoutingFlight)
  const [pilot, setPilot] = useState(false)
  const [ao, setAo] = useState(true)
  const [haze, setHaze] = useState(true)
  const [clouds, setClouds] = useState(true)
  const [shafts, setShafts] = useState(true)
  const pins = useRef(new Map())
  const scouting = useRef(null)
  const isWendell = manifestUrl.href === defaultManifest.href
  const [view, setView] = useState(isWendell && !pageUrl.searchParams.has('map') ? 'intro' : 'map')
  const displayRef = useRef(null)
  const viewportRef = useRef(null)
  const { phase, start, mapReady, isBusy, overlay, video } = useMenuTransition(displayRef, viewportRef, destination => {
    const site = destination.startsWith('station-') ? stations[Number(destination.slice(8)) - 1] : null
    if (destination === 'map' || site) {
      selectStation(site)
      setSpectator(!site && scoutingFlight)
      setResetView(value => value + 1)
      setView('map')
    } else setView(destination)
  })
  const [introReady, setIntroReady] = useState(false)
  const placement = useMemo(() => terrain && isWendell ? introLocation(terrain) : null, [terrain, isWendell])
  const [devOpen, setDevOpen] = useState(true)
  const toggleDev = () => setDevOpen(open => !open)
  const opening = Boolean(placement && view !== 'map' && !pilot)
  const fixedView = isWendell && !scoutingFlight ? aerialMapView : null
  const mapControls = [
    { label: 'Contours', detail: '10 m', checked: contours, set: setContours },
    terrain?.manifest.waterways && { label: 'Waterways', checked: streams, set: setStreams },
    terrain?.manifest.ambientOcclusion && { label: 'Terrain AO', checked: ao, set: setAo },
    { label: 'Clouds', checked: clouds, set: setClouds },
    { label: 'Haze', checked: haze, set: setHaze },
    { label: 'Light shafts', checked: shafts, set: setShafts, disabled: !haze },
  ].filter(Boolean)

  function backToCamera() {
    selectStation(null)
    setView('intro')
  }

  useEffect(() => {
    function returnHome(event) {
      if (event.key !== 'Escape' || event.repeat || isBusy() ||
          document.querySelector('.attributions-panel[open]')) return
      event.preventDefault()
      if (!isWendell) {
        window.location.assign(new URL('./', window.location.href))
        return
      }
      if (station) {
        selectStation(null)
        return
      }
      if (pilot) {
        setPilot(false)
        return
      }
      if (view === 'map' || view === 'analysis' || view === 'evaluate') {
        setView('intro')
        return
      }
    }
    window.addEventListener('keydown', returnHome)
    return () => window.removeEventListener('keydown', returnHome)
  }, [view, isWendell, pilot, station])

  useEffect(() => {
    if (view !== 'map' || pilot || (!scoutingFlight && !station)) return
    function toggleSpectator(event) {
      if (event.code !== 'KeyP' || event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
          event.target.closest?.('input, textarea, select, [contenteditable], .attributions-panel')) return
      event.preventDefault()
      setSpectator(value => !value)
    }
    window.addEventListener('keydown', toggleSpectator)
    return () => window.removeEventListener('keydown', toggleSpectator)
  }, [view, pilot, station])

  useEffect(() => {
    if (!scoutingFlight || !isWendell || !terrain) return
    function togglePilot(event) {
      if (event.code !== 'KeyH' || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          event.target.closest?.('input, textarea, select, [contenteditable], .attributions-panel')) return
      event.preventDefault()
      setPilot(value => !value)
    }
    window.addEventListener('keydown', togglePilot)
    return () => window.removeEventListener('keydown', togglePilot)
  }, [isWendell, terrain])

  function activate(destination) {
    if (isBusy()) return
    if (destination === 'github') window.open(projectUrl, '_blank', 'noopener,noreferrer')
    else start(destination)
  }
  useEffect(() => {
    const controller = new AbortController()
    let loaded
    loadTerrain(manifestUrl, controller.signal, { chunkSize: 4 }).then(result => {
      if (controller.signal.aborted) result.dispose()
      else {
        loaded = result
        setTerrain(result)
      }
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message)
    })
    return () => {
      controller.abort()
      loaded?.dispose()
    }
  }, [])

  return <main>
    <div className="walkthrough-stage">
      {scoutingFlight && view === 'map' && !pilot && terrain && !station && <MapDashboard open={devOpen} onToggle={toggleDev} controls={mapControls}
        reset={() => { selectStation(null); setResetView(value => value + 1) }}
        back={isWendell ? backToCamera : null} />}
      <section ref={viewportRef} className="viewport" tabIndex={0} aria-label={pilot ? 'Paper birch pilot. Drag or use arrows to orbit.' : fixedView && !spectator ? 'Interactive terrain map. Look with the pointer, arrows, or IJKL.' : 'Interactive terrain map. Move with WASD or arrows. Look with the pointer or IJKL.'}>
        {terrain && <Canvas frameloop="demand" camera={{ near: 1, far: 20000, fov: 38 }}>
          <TerrainScene terrain={terrain} pilot={pilot} spectator={spectator} fixedView={fixedView} scouting={scouting} contours={contours} streams={streams} station={station} pins={pins} ao={ao} haze={haze} shafts={shafts} clouds={clouds} resetView={resetView} opening={opening} placement={placement} displayRef={displayRef} onIntroReady={setIntroReady} showDisplay={introReady && view === 'intro'} onMapReady={view === 'map' && phase === 'loading' ? mapReady : null} />
        </Canvas>}
        {error && <p role="alert">{error}</p>}
      </section>
      {!error && (!terrain || (placement && !pilot && view === 'intro' && !introReady)) && <InitialLoading />}
      {placement && introReady && !pilot && view === 'intro' && <TrailDisplay
        displayRef={displayRef}
        activate={activate}
        locked={phase !== 'idle'}
      />}
      {!pilot && (view === 'analysis' || view === 'evaluate') && <ModelPanel view={view} back={() => setView('intro')} />}
      {view === 'map' && !pilot && terrain && isWendell && !station && <div className="station-pins" aria-label="Simulated stations">
        {stations.map(site => <button
          key={site.id}
          type="button"
          className="station-pin"
          aria-label={`${site.id} · ${site.name}`}
          title={`${site.id} · ${site.name}`}
          aria-pressed={station === site}
          onClick={() => selectStation(site)}
          ref={node => { if (node) pins.current.set(site, node); else pins.current.delete(site) }}
        ><img src="./icon/trailcamicon.png" alt="" /></button>)}
      </div>}
      {scoutingFlight && view === 'map' && !pilot && !station && <KeybindHint scouting={scouting} allowFlight={spectator || !fixedView} />}
      {view === 'map' && !pilot && terrain && isWendell && !station && <StationMagnet pins={pins} select={selectStation} />}
      {station && !pilot && <StationTimeline station={station} spectator={spectator} close={() => selectStation(null)} />}
      {view === 'map' && !pilot && terrain && <Attributions manifest={terrain.manifest}
        isWendell={isWendell} projectUrl={projectUrl} />}
      <MenuTransition phase={phase} overlay={overlay} video={video} />
    </div>
  </main>
}

createRoot(document.getElementById('root')).render(<App />)
