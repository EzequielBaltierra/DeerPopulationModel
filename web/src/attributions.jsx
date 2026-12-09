import React, { useRef } from 'react'
import wendellSource from '../terrain/wendell-forest-dem-0.5m.json'

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const spacing = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

function TerrainDetails({ manifest, isWendell }) {
  const [west, south, east, north] = manifest.bounds ?? []
  const [low, high] = manifest.elevationRange ?? []
  const hasBounds = [west, south, east, north].every(Number.isFinite)
  const hasGrid = hasBounds && manifest.columns > 1 && manifest.rows > 1
  return <section aria-labelledby="attributions-terrain">
    <h3 id="attributions-terrain">Georeferenced terrain</h3>
    <p>{isWendell
      ? 'The forest uses a 2 × 2 km elevation crop in Wendell, Massachusetts. Vegetation and camera placements are illustrative.'
      : manifest.title}</p>
    <dl>
      {isWendell && <>
        <dt>Horizontal reference</dt><dd>{wendellSource.horizontalCRS}</dd>
        <dt>Vertical reference</dt><dd>{wendellSource.verticalDatum}</dd>
        <dt>Source elevation grid</dt><dd>{spacing.format(wendellSource.cellSizeMeters)} m cells</dd>
      </>}
      {hasGrid && <>
        <dt>Viewer elevation grid</dt>
        <dd>{integer.format(manifest.columns)} × {integer.format(manifest.rows)} samples
          {isWendell && ` at ${spacing.format((east - west) / (manifest.columns - 1))} m spacing`}</dd>
      </>}
      {[low, high].every(Number.isFinite) && <>
        <dt>Elevation range</dt><dd>{integer.format(low)}–{integer.format(high)} m</dd>
      </>}
      {isWendell && hasBounds && <>
        <dt>Crop bounds</dt>
        <dd>E {integer.format(west)}–{integer.format(east)} m<br />
          N {integer.format(south)}–{integer.format(north)} m</dd>
      </>}
    </dl>
    {isWendell ? <p><strong>Layers:</strong> USGS 3DEP elevation, MassGIS 2016 land cover,
      and MassDEP hydrography. The source DEM uses 0.5 m cells; the viewer uses a coarser base grid
      with finer tiles in selected areas.</p>
      : !!manifest.credits?.length && <p><strong>Sources:</strong> {manifest.credits.join(' · ')}</p>}
  </section>
}

export function Attributions({ manifest, isWendell, projectUrl }) {
  const dialog = useRef(null)
  const trigger = useRef(null)
  return <>
    <button type="button" className="attributions-trigger" ref={trigger}
      aria-haspopup="dialog" aria-controls="viewer-attributions"
      onClick={() => dialog.current.showModal()}>Disclaimers / Attributions</button>
    <dialog className="attributions-panel" ref={dialog} id="viewer-attributions"
      aria-labelledby="viewer-attributions-title"
      onClose={() => trigger.current?.focus({ preventScroll: true })}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) dialog.current.close() }}>
      <aside className="attributions-content">
        <div className="attributions-heading">
          <h2 id="viewer-attributions-title">Disclaimers / Attributions</h2>
          <button type="button" aria-label="Close attributions" autoFocus
            onClick={() => dialog.current.close()}>Close</button>
        </div>
        <TerrainDetails manifest={manifest} isWendell={isWendell} />
        <section aria-labelledby="attributions-study">
          <h3 id="attributions-study">Camera data and scope</h3>
          <p>Recorded bursts and species annotations come from LILA BC’s AMMonitor collection.
            USGS Massachusetts Wildlife Monitoring records link images to source stations and equipment.
            Map pins show illustrative placements for the demo. The classifier scores deer presence
            in sampled bursts. Those scores cannot establish deer population size.</p>
        </section>
        <section aria-labelledby="attributions-tools">
          <h3 id="attributions-tools">Software and assets</h3>
          <ul>
            <li><strong>React and React DOM:</strong> menu, controls, and data panels.</li>
            <li><strong>Three.js and React Three Fiber:</strong> terrain, camera views, and vegetation.</li>
            <li><strong>Vite:</strong> builds and serves the frontend in development.</li>
            <li><strong>Python, Pillow, PyTorch, and TorchVision:</strong> local image decoding and MobileNetV3-Small inference.</li>
            <li><strong>NumPy, Rasterio, Pillow, and Shapely:</strong> offline terrain preparation.</li>
            <li><strong>Camera model:</strong> Trail Cam by ionizedgames (CC BY 4.0).</li>
          </ul>
          <p className="attributions-links">
            <a href={projectUrl + '/blob/main/ATTRIBUTION.md'} target="_blank" rel="noreferrer">Full attribution</a>
            <a href={projectUrl + '/blob/main/web/README.md#terrain-inputs'} target="_blank" rel="noreferrer">Terrain and asset notes</a>
          </p>
        </section>
      </aside>
    </dialog>
  </>
}
