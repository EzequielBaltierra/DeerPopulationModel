import React, { useEffect, useRef, useState } from 'react'
import { captureMetadata, encounterCsv, formatCaptureTime, groupCaptures, selectEncounterFrames } from './bulk-encounters.js'

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 })
const pageSize = 20

export function BulkEvaluation({ evaluate, close }) {
  const [files, setFiles] = useState([])
  const [gap, setGap] = useState('90')
  const [fallback, setFallback] = useState(false)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [report, setReport] = useState(null)
  const [page, setPage] = useState(0)
  const active = useRef(null)
  const first = useRef(null)
  useEffect(() => {
    first.current?.focus()
    return () => { active.current?.abort(); active.current = null }
  }, [])

  function pick(event) {
    setFiles(Array.from(event.target.files).filter(file => /\.(jpe?g|png)$/i.test(file.name)))
    setReport(null)
    setMessage('')
  }

  async function submit(event) {
    event.preventDefault()
    if (!files.length || active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setRunning(true)
    setReport(null)
    setPage(0)
    const captures = []
    const rows = []
    const skipped = []
    let total = 0
    let fatal = ''
    try {
      for (const [index, file] of files.entries()) {
        if (signal.aborted) break
        if (index % 10 === 0) setMessage('Reading timestamps · ' + (index + 1) + ' / ' + files.length)
        try {
          const info = await captureMetadata(file, fallback)
          if (info.time == null) skipped.push(file.name)
          else captures.push(info)
        } catch {
          skipped.push(file.name)
        }
      }
      if (!signal.aborted) {
        const groups = groupCaptures(captures, Number(gap))
        total = groups.length
        for (const group of groups) {
          if (signal.aborted) break
          setMessage('Scoring encounter ' + (rows.length + 1) + ' / ' + total)
          const frames = selectEncounterFrames(group.captures)
          const form = new FormData()
          for (const frame of frames) form.append('frames', frame.file)
          try {
            if (frames.reduce((size, frame) => size + frame.file.size, 0) > 29.5 * 1024 * 1024) {
              throw new Error('Selected frames exceed the 30 MB upload limit.')
            }
            const result = await evaluate(form, signal)
            rows.push({ ...group, frames, result })
          } catch (error) {
            if (signal.aborted) break
            if (error instanceof TypeError || error.message.includes('Start the local inference server')) {
              fatal = error instanceof TypeError ? 'Unable to reach the local inference server.' : error.message
              break
            }
            rows.push({ ...group, frames, error: error.message })
          }
        }
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        setReport({ rows, total, skipped, read: captures.length + skipped.length })
        setRunning(false)
        setMessage(signal.aborted ? 'Import stopped. Completed results are available below.' : fatal)
      }
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([encounterCsv(report.rows)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'trail-camera-encounters.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const detected = report?.rows.filter(row => row.result?.detected).length ?? 0
  const failed = report?.rows.filter(row => row.error).length ?? 0
  const pageCount = Math.ceil((report?.rows.length ?? 0) / pageSize)

  return <section className="model-panel bulk-panel" aria-labelledby="bulk-heading">
    <button ref={first} type="button" onClick={close}>Back to live evaluation</button>
    <h2 id="bulk-heading">Bulk encounter report</h2>
    <p>Import JPEG or PNG photos. Captures from the same camera group form an encounter until the time gap exceeds the setting below.</p>
    <form onSubmit={submit}>
      <label>Choose photos <input type="file" multiple accept="image/jpeg,image/png" onChange={pick} disabled={running} /></label>
      <label>Or choose a folder <input type="file" webkitdirectory="" multiple onChange={pick} disabled={running} /></label>
      <p className="bulk-note">Use one camera per folder if the photos lack a camera serial or a filename prefix. Capture times come from JPEG EXIF or timestamped filenames.</p>
      <label>Time gap in seconds <input type="number" min="1" max="3600" step="1" required value={gap}
        disabled={running} onChange={event => setGap(event.target.value)} /></label>
      <label><input type="checkbox" checked={fallback} disabled={running}
        onChange={event => setFallback(event.target.checked)} /> Use file modification time when capture time is missing</label>
      <p className="bulk-note">The model scores up to three frames per encounter. Longer encounters use the first, middle, and last frames.</p>
      <div className="bulk-actions">
        <button disabled={running || !files.length}>Analyze {files.length || ''} {files.length === 1 ? 'photo' : 'photos'}</button>
        {running && <button type="button" onClick={() => active.current?.abort()}>Stop</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {report && <section aria-label="Encounter results">
      <h3>Encounter results</h3>
      <p>{report.rows.length} / {report.total} encounters processed · {detected} deer detected · {report.rows.length - detected - failed} deer not detected · {failed} failed</p>
      <p className="bulk-note">These are encounter counts. A deer may trigger the camera more than once.</p>
      {report.read < files.length && <p>{files.length - report.read} photos were not processed.</p>}
      {report.skipped.length > 0 && <details><summary>{report.skipped.length} {report.skipped.length === 1 ? 'photo' : 'photos'} skipped without a usable time</summary>
        <ul>{report.skipped.slice(0, 20).map((name, i) => <li key={i}>{name}</li>)}</ul>
        {report.skipped.length > 20 && <small>Showing the first 20 skipped filenames.</small>}
      </details>}
      {report.rows.length > 0 && <>
        <button type="button" onClick={download}>Download CSV</button>
        <div className="metrics-scroll"><table>
          <thead><tr><th>Camera / start</th><th>Photos</th><th>Decision</th><th>Deer score</th></tr></thead>
          <tbody>{report.rows.slice(page * pageSize, (page + 1) * pageSize).map((row, i) =>
            <tr key={i}><td>{row.camera}<br />{formatCaptureTime(row.start)}</td>
              <td>{row.captures.length}</td>
              <td>{row.result ? (row.result.detected ? 'Deer detected' : 'Deer not detected') : row.error}</td>
              <td>{row.result ? percent.format(row.result.score) : '—'}</td></tr>)}</tbody>
        </table></div>
        {pageCount > 1 && <div className="bulk-actions">
          <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page + 1} of {pageCount}</span>
          <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </>}
    </section>}
  </section>
}
