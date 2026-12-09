import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StationBurstThumbnail, useStationCaptures } from './station-captures.jsx'
import { buildStationTimeline, formatSequenceStamp } from './station-timeline-model.js'

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 })
const labels = { deer: 'Deer', empty: 'Empty', other_animal: 'Other animal' }
const verdict = { tp: 'Correct', tn: 'Correct', fp: 'False positive', fn: 'Missed deer' }

export function StationTimeline({ station, close, spectator }) {
  const { data, apiStatus, evaluations, evaluatingId, evalError, evaluateSequence } = useStationCaptures(station)
  const [reserved, setReserved] = useState(false)
  const [selected, setSelected] = useState(0)
  const track = useRef(null)
  const entries = useMemo(() => buildStationTimeline(station, data, evaluations)
    .filter(entry => entry.kind === (reserved ? 'reserved' : 'history')), [station, data, evaluations, reserved])
  const index = Math.min(selected, Math.max(0, entries.length - 1))
  const active = entries[index]

  useEffect(() => {
    setSelected(0)
    setReserved(false)
  }, [station.sourceId])

  useEffect(() => {
    track.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [index, entries])

  useEffect(() => {
    function step(event) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.target.closest?.('input, select, textarea, [contenteditable], .attributions-panel')) return
      const focusedTrack = track.current?.contains(event.target)
      if (spectator && !focusedTrack) return
      const end = entries.length - 1
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: end }[event.key]
      if (next === undefined || end < 0) return
      event.preventDefault()
      event.stopPropagation()
      const target = Math.max(0, Math.min(end, next))
      setSelected(target)
      if (focusedTrack) track.current?.children[target]?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', step, true)
    return () => window.removeEventListener('keydown', step, true)
  }, [entries.length, index, spectator])

  return <aside className="sequence-timeline" aria-label={station.id + ' sequence timeline'}>
    {active && <section className="sequence-viewer" aria-label="Selected sequence">
      {active.previews.length ? <StationBurstThumbnail sequence={active} />
        : <p className="sequence-no-frame">Preview unavailable locally</p>}
      <div className="sequence-details">
        <p className="sequence-date">{formatSequenceStamp(active.capturedAt)} · {station.sourceId}{active.equipmentIds.length > 0 && ': ' + active.equipmentIds.join(', ')}</p>
        <dl>
          <dt>Label</dt><dd>{labels[active.referenceLabel] ?? 'Unavailable'}</dd>
          <dt>Prediction</dt><dd>{active.scored ? (active.detected ? 'Deer' : 'Non-deer') : 'Awaiting analysis'}</dd>
          <dt>Deer score</dt><dd title="Maximum model score across the selected frames">{active.score === null ? '—' : percent.format(active.score)}</dd>
          <dt>Result</dt><dd data-outcome={active.outcome}>{verdict[active.outcome] ?? '—'}</dd>
        </dl>
        {reserved && <button type="button" disabled={evaluatingId === active.id || !active.previews.length}
          onClick={() => evaluateSequence(active.id)}>{evaluatingId === active.id ? 'Analyzing…' : 'Run inference'}</button>}
        {reserved && evalError && <p role="alert">{evalError}</p>}
      </div>
    </section>}
    <div className="sequence-controls">
      <button type="button" onClick={close}>Back to map</button>
      <span>{station.name}</span>
      {entries.length > 0 && <div className="sequence-stepper" role="group" aria-label="Browse sequences">
        <button type="button" aria-label="Previous sequence" disabled={index === 0} onClick={() => setSelected(index - 1)}>←</button>
        <span>{index + 1} / {entries.length}</span>
        <button type="button" aria-label="Next sequence" disabled={index === entries.length - 1} onClick={() => setSelected(index + 1)}>→</button>
      </div>}
      {data?.reserved?.length > 0 && <button type="button" aria-pressed={reserved}
        onClick={() => { setReserved(!reserved); setSelected(0) }}>{reserved ? 'View archive' : 'Analyze captures'}</button>}
    </div>
    {entries.length ? <div className="sequence-scroll">
      <div ref={track} className="sequence-track" role="listbox" aria-label={reserved ? 'Reserved captures' : 'Archived captures'} aria-orientation="horizontal">
        {entries.map((entry, i) => <button key={entry.id} type="button" role="option" aria-selected={index === i}
          data-outcome={entry.outcome} tabIndex={index === i ? 0 : -1} onClick={() => setSelected(i)}
          aria-label={formatSequenceStamp(entry.capturedAt) + ', ' + (verdict[entry.outcome] ?? 'awaiting analysis')}
          title={formatSequenceStamp(entry.capturedAt)}>
          <span aria-hidden="true">{i === 0 || (i % 3 === 0 && i < entries.length - 3) || (i === entries.length - 1 && entries.length > 3) ? entry.capturedAt?.slice(2, 7) : ''}</span>
        </button>)}
      </div>
    </div> : <p className="sequence-unavailable" role="status">{apiStatus === 'loading' ? 'Loading archive…' :
      apiStatus === 'unavailable' ? 'Start the local viewer to load archived sequences.' : 'No captures in this archive.'}</p>}
  </aside>
}
