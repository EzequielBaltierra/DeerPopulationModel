import React, { useEffect, useMemo, useRef, useState } from 'react'
import evaluation from '../../docs/web-contract/v1/evaluation.json'
import joinSummary from '../../data/join_summary.json'
import { RecOverlay } from './rec-overlay.jsx'
import { BulkEvaluation } from './bulk-evaluation.jsx'

export const projectUrl = 'https://github.com/EzequielBaltierra/DeerPopulationModel'

const names = {
  train_majority: 'Training majority baseline',
  release: 'Matched final-block fine-tune',
}
const methods = Object.entries(evaluation.test.metricsByMethod)
const final = evaluation.test.metricsByMethod.release
const percent = value => new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(value)

const referenceLabels = { deer: 'Deer', empty: 'Empty', other_animal: 'Other animal' }

const previewFrameMs = 1000 / 1.5

function BurstFrames({ previews, playing = true, children }) {
  const [frame, setFrame] = useState(0)
  const [loaded, setLoaded] = useState(0)
  const ready = () => setLoaded(count => count + 1)

  useEffect(() => {
    setFrame(0)
    setLoaded(0)
  }, [previews])

  useEffect(() => {
    if (!playing || previews.length <= 1 || loaded < previews.length) return
    const timer = window.setInterval(() => setFrame(index => (index + 1) % previews.length), previewFrameMs)
    return () => window.clearInterval(timer)
  }, [loaded, playing, previews.length])
  return <>
    <div className="example-frames">
      {previews.map((url, index) => <img key={url} src={url}
        className={index === frame ? 'current-frame' : ''}
        aria-hidden={index !== frame}
        alt={`Recorded burst frame ${index + 1} of ${previews.length}`}
        onLoad={ready} onError={ready} />)}
    </div>
    {children?.(frame)}
  </>
}

export function BurstPreview({ example }) {
  const count = example.previews.length
  return <figure className="example-preview">
    <BurstFrames previews={example.previews}>{frame =>
      <figcaption>Frame {count === 1 ? '1' : (frame + 1) + '/' + count}</figcaption>
    }</BurstFrames>
  </figure>
}

async function requestEvaluation(data, signal) {
  const response = await fetch('./api/evaluate', { method: 'POST', body: data, signal })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Start the local inference server to score images.')
  }
  const payload = await response.json()
  if (!response.ok) throw new Error(payload.error || 'Evaluation failed.')
  return payload
}

function RecordedEvaluation({ back, openBulk }) {
  const [examples, setExamples] = useState(null)
  const [uploadedBurst, setUploadedBurst] = useState(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [scored, setScored] = useState(null)
  const exit = useRef(null)

  const sequenceList = useMemo(() => {
    const items = []
    if (uploadedBurst) items.push(uploadedBurst)
    if (examples?.length) items.push(...examples)
    return items
  }, [uploadedBurst, examples])

  const example = sequenceList[index] ?? null
  const activeScore = scored?.id === example?.id ? scored : null

  useEffect(() => {
    exit.current?.focus({ preventScroll: true })
    const controller = new AbortController()
    fetch('./api/examples', { signal: controller.signal })
      .then(response => {
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
          throw new Error('Start the local inference server to load recorded sequences.')
        }
        return response.json()
      })
      .then(payload => { if (!controller.signal.aborted) setExamples(payload.examples) })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!example) return
    const controller = new AbortController()
    const data = new FormData()
    if (example.uploaded && example.files?.length) {
      for (const file of example.files) data.append('frames', file)
    } else {
      data.set('example', example.id)
    }
    requestEvaluation(data, controller.signal)
      .then(result => { if (!controller.signal.aborted) setScored({ id: example.id, result }) })
      .catch(error => { if (!controller.signal.aborted) setScored({ id: example.id, error: error.message }) })
    return () => controller.abort()
  }, [example])

  function move(step) {
    if (sequenceList.length > 1) {
      setScored(null)
      setIndex(value => (value + step + sequenceList.length) % sequenceList.length)
    }
  }

  function handleUploadedBurst(nextBurst) {
    setUploadedBurst(prev => {
      if (prev) {
        prev.previews?.forEach(url => URL.revokeObjectURL(url))
      }
      return nextBurst
    })
    setScored(null)
    setIndex(0)
  }

  useEffect(() => () => {
    if (uploadedBurst) {
      uploadedBurst.previews?.forEach(url => URL.revokeObjectURL(url))
    }
  }, [uploadedBurst])

  useEffect(() => {
    function navigate(event) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
          || event.target.closest?.('input, select, textarea, [contenteditable], .live-upload[open]')) return
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key]
      if (!step) return
      event.preventDefault()
      move(step)
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [sequenceList.length])

  const result = activeScore?.result
  const reference = example && referenceLabels[example.referenceLabel]
  const speciesLabels = example?.sourceLabels?.filter(label => label.toLowerCase() !== 'empty') ?? []
  return <section className="live-evaluation" aria-label="Live evaluation" tabIndex={-1}>
    {example && <BurstFrames key={example.id} previews={example.previews} playing={playing}>{frame =>
      <div className="live-frame-info">
        Frame {frame + 1}/{example.previews.length}
        {result && <span> · Frame score {percent(result.scores[frame])}</span>}
      </div>
    }</BurstFrames>}
    <RecOverlay />
    <button ref={exit} className="live-exit" type="button" onClick={back}><kbd>Esc</kbd> Exit live evaluation</button>
    <details className="live-upload">
      <summary>Upload images</summary>
      <UploadEvaluation onLoadBurst={handleUploadedBurst} />
    </details>
    <button className="bulk-open" type="button" onClick={openBulk}>Bulk import and report</button>
    {!example && <p className="live-message" role={loadError ? 'alert' : 'status'}>
      {loadError || (examples ? 'No recorded sequences are available in the local image cache.' : 'Loading recorded sequences…')}
    </p>}
    {example && <div className="live-hud">
      <div className="live-sequence-meta">
        <strong>{example.uploaded ? 'Upload' : `Replay · ${[example.station, ...(example.equipmentIds ?? [])].filter(Boolean).join(' / ')}`}</strong>
        {example.capturedAt && <time title="Camera local time">{example.capturedAt}</time>}
      </div>
      <div className="live-decision" role="status">
        <div>
          <strong>{result ? (result.detected ? 'Deer detected' : 'Deer not detected')
            : activeScore?.error ? 'Inference unavailable' : 'Scoring…'}</strong>
          {result && <span> · {percent(result.score)} deer score</span>}
        </div>
        <small>
          {example.uploaded ? 'Unlabeled' : `Label: ${speciesLabels.join(', ') || reference || 'Unavailable'}`}
          {result && ` · Cutoff ${percent(result.threshold)} · ${result.seconds} s`}
        </small>
        {activeScore?.error && <small>{activeScore.error}</small>}
      </div>
      <div className="live-navigation" role="group" aria-label="Recorded sequence navigation">
        <button type="button" aria-label="Previous sequence" onClick={() => move(-1)} disabled={sequenceList.length < 2}>←</button>
        <span aria-live="polite" title={example.sequenceId}>{index + 1} / {sequenceList.length}</span>
        <button type="button" aria-label="Next sequence" onClick={() => move(1)} disabled={sequenceList.length < 2}>→</button>
        <button type="button" onClick={() => setPlaying(value => !value)}
          disabled={example.frames < 2}>{playing ? 'Pause' : 'Play'}</button>
      </div>
    </div>}
  </section>
}

function UploadEvaluation({ onLoadBurst }) {
  const [files, setFiles] = useState([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event) {
    event.preventDefault()
    if (files.length < 1 || files.length > 3) {
      setError('Choose one to three images from the same capture.')
      return
    }
    if (onLoadBurst) {
      const previews = files.map(file => URL.createObjectURL(file))
      onLoadBurst({
        id: `upload-${Date.now()}`,
        uploaded: true,
        files,
        previews,
        frames: files.length,
        capturedAt: files.map(file => file.name).join(', '),
      })
      return
    }
    const data = new FormData()
    for (const file of files) data.append('frames', file)
    setRunning(true)
    setError('')
    setResult(null)
    const controller = new AbortController()
    request.current = controller
    try {
      const payload = await requestEvaluation(data, controller.signal)
      setResult(payload)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (!controller.signal.aborted) setRunning(false)
    }
  }

  return <>
    <p>Choose up to three images from one capture.</p>
    <form onSubmit={submit}>
      <div className="evaluation-input">
        <label htmlFor="frames">JPEG or PNG files</label>
        <input id="frames" type="file" accept="image/jpeg,image/png" multiple disabled={running}
          onChange={event => { setFiles(Array.from(event.target.files)); setError(''); setResult(null) }} />
      </div>
      <button disabled={running || !files.length}>
        {running ? 'Evaluating…' : onLoadBurst ? 'Load into live viewfinder' : 'Evaluate images'}
      </button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <div className="evaluation-result" role="status">
      <h3>{result.detected ? 'Deer detected' : 'Deer not detected'}</h3>
      <p>Maximum score {percent(result.score)} · Threshold {percent(result.threshold)} · {result.seconds} s</p>
      <ol>{result.scores.map((score, index) => <li key={index}>{files[index]?.name} · {percent(score)}</li>)}</ol>
    </div>}
  </>
}

function ModelDescription() {
  const vermont = evaluation.vermont
  return <>
    <h3>From image classifier to deer detector</h3>
    <p>We started with ImageNet-pretrained {evaluation.model.encoder}, froze the earlier CNN layers, and fine-tuned the final CNN block and a new linear head. Each RGB frame is resized, center-cropped to 224 × 224, and normalized. Global average pooling produces 576 features per frame, and the head gives each frame one deer logit.</p>

    <h3>Training data and joins</h3>
    <p>We trained on the Massachusetts subset of LILA AMMonitor trail-camera captures. We matched each LILA filename to its USGS media record, then followed the recorded visit to the station and equipment records. The join linked {joinSummary.image_records.toLocaleString('en-US')} images to {joinSummary.matched_usgs_stations} stations. Equipment stayed a separate field because cameras could be moved between stations.</p>
    <p>We grouped frames by source sequence ID and kept up to {evaluation.model.maxFrames} ordered frames per sequence. A deer annotation anywhere in the source sequence made it positive. Empty and other-animal sequences were negative, and unresolved labels were excluded. We split by station so the same location could not appear in both training and evaluation.</p>

    <h3>How bursts are scored</h3>
    <p>The final CNN block and the new head were trained on {evaluation.training.sequences.toLocaleString('en-US')} complete sequences and {evaluation.training.frames.toLocaleString('en-US')} frames. The training loss used the highest frame logit in each burst. At inference, the highest sigmoid score is compared with the validation cutoff of {evaluation.model.threshold.toFixed(2)}. Massachusetts validation selected epoch {evaluation.model.selectedEpoch} and the cutoff using {evaluation.validation.sequences} sequences.</p>

    <h3>Held-out results</h3>
    <p>Both methods were evaluated on the same {evaluation.test.sequences} complete sequences from {evaluation.test.stations} Massachusetts test stations. The test set was reused in development comparisons.</p>
    <div className="metrics-scroll"><table>
      <thead><tr><th>Method</th><th>Threshold</th><th>Precision</th><th>Recall</th><th>Deer F1</th></tr></thead>
      <tbody>{methods.map(([id, method]) => <tr key={id}>
        <th scope="row">{names[id]}</th><td>{method.threshold}</td>
        <td>{percent(method.precision)}</td><td>{percent(method.recall)}</td><td>{Number(method.f1).toFixed(4)}</td>
      </tr>)}</tbody>
    </table></div>
    <p>The release detected {final.tp} of {final.tp + final.fn} deer sequences and produced {final.fp} false alarms. The displayed score measures deer presence in the burst.</p>
    <details>
      <summary>Vermont external test</summary>
      <p>This checkpoint reached {vermont.f1.toFixed(3)} deer F1 and {vermont.average_precision.toFixed(3)} average precision on {vermont.sequences} Vermont bursts at the same {vermont.threshold} cutoff. It found {vermont.tp} of {vermont.tp + vermont.fn} deer bursts and produced {vermont.fp} false alarms.</p>
    </details>
    <p><a href={projectUrl + '/blob/main/docs/MODEL_TRAINING.md'} target="_blank" rel="noreferrer">Training notes and metrics</a> · <a href={projectUrl + '/blob/main/docs/DATA_VERIFICATION.md'} target="_blank" rel="noreferrer">Dataset verification</a></p>
  </>
}

export function ModelPanel({ view, back }) {
  const [bulk, setBulk] = useState(false)
  if (view === 'evaluate') return bulk
    ? <BulkEvaluation evaluate={requestEvaluation} close={() => setBulk(false)} />
    : <RecordedEvaluation back={back} openBulk={() => setBulk(true)} />
  return <section className="model-panel" aria-labelledby="model-panel-title">
    <button type="button" onClick={back} autoFocus>Back to trail camera</button>
    <h2 id="model-panel-title">Model description</h2>
    <ModelDescription />
  </section>
}
