import React, { useEffect } from 'react'

const previewModels = [
  { id: 'pine', key: '1', label: 'Pine' },
  { id: 'birch', key: '2', label: 'Birch' },
  { id: 'fern', key: '3', label: 'Fern' },
  { id: 'meadowsweet', key: '4', label: 'Meadowsweet' },
  { id: 'deer', key: '5', label: 'Deer' },
]

const deerAnims = [
  { key: 'J', id: 'idle', label: 'Idle' },
  { key: 'K', id: 'walk', label: 'Walk' },
  { key: 'L', id: 'run', label: 'Run' },
]

const birchPatterns = [
  { key: 'A', label: 'Single trunk' },
  { key: 'B', label: 'Split base' },
  { key: 'C', label: 'Side leader' },
]

const meadowsweetViews = [
  { key: 'H', label: 'Composite' },
  { key: 'J', label: 'Flower head' },
  { key: 'K', label: 'Grass bundle' },
  { key: 'L', label: 'Stem & leaves' },
]

function DevDrawer({ open, onToggle, title, meta, ariaLabel, className = '', children }) {
  useEffect(() => {
    function onKey(event) {
      const isBackquote = event.code === 'Backquote' || event.key === '`'
      if (!isBackquote || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
          || event.target.closest?.('textarea, select, [contenteditable], input:not([type="checkbox"])')) return
      event.preventDefault()
      onToggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onToggle])

  return <aside className={`dev-drawer${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`} aria-label={ariaLabel}>
    <div className="dev-drawer-body" inert={!open}>
      <div className="dev-drawer-head">
        <span className="dev-drawer-title">{title}</span>
        {meta && <span className="dev-drawer-meta">{meta}</span>}
      </div>
      {children}
    </div>
    <button
      type="button"
      className="dev-drawer-tab"
      aria-expanded={open}
      aria-keyshortcuts="`"
      aria-label={open ? `Hide ${ariaLabel}` : `Show ${ariaLabel}`}
      title={open ? 'Hide dev controls (`)' : 'Show dev controls (`)'}
      onClick={onToggle}
    >
      <span aria-hidden="true">{open ? '‹' : '›'}</span>
    </button>
  </aside>
}

export function MapDashboard({ open, onToggle, controls, reset, back }) {
  useEffect(() => {
    function onKey(event) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
          || event.target.closest?.('textarea, select, [contenteditable], input:not([type="checkbox"])')
          || !/^[1-9]$/.test(event.key)) return
      const control = controls[Number(event.key) - 1]
      if (!control || control.disabled) return
      event.preventDefault()
      control.set(!control.checked)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controls])

  return <DevDrawer open={open} onToggle={onToggle} title="Map" ariaLabel="Terrain controls">
    <table className="dev-table" aria-label="Scene layers">
      <tbody>
        {controls.map((control, index) => {
          const inputId = `map-ctrl-${index + 1}`
          return <tr key={control.label} className={control.disabled ? 'is-disabled' : undefined}>
            <td>
              <label htmlFor={inputId}>
                <span>{control.label}{control.detail && <span className="dev-note"> {control.detail}</span>}</span>
              </label>
            </td>
            <td className="dev-cell-end">
              <input
                id={inputId}
                type="checkbox"
                checked={control.checked}
                disabled={control.disabled}
                aria-keyshortcuts={String(index + 1)}
                onChange={event => control.set(event.target.checked)}
              />
            </td>
          </tr>
        })}
      </tbody>
    </table>
    <div className="dev-actions">
      <button type="button" onClick={reset}>Reset</button>
      {back && <button type="button" onClick={back}>Camera</button>}
    </div>
  </DevDrawer>
}

export function PreviewDashboard({
  open, onToggle, model, seed, pattern, fernDetail, meadowsweetView, deerAnim,
  selectModel, selectPattern, selectFernDetail, selectMeadowsweetView, selectDeerAnim, back,
}) {
  useEffect(() => {
    function onKey(event) {
      const key = event.key.toUpperCase()
      const isModelShortcut = ['1', '2', '3', '4', '5'].includes(event.key)
      const isBirchShortcut = model === 'birch' && ['A', 'B', 'C'].includes(key)
      const isMeadowsweetViewShortcut = model === 'meadowsweet' && ['H', 'J', 'K', 'L'].includes(key)
      const isDeerAnimShortcut = model === 'deer' && ['J', 'K', 'L'].includes(key)
      if ((!isModelShortcut && !isBirchShortcut && !isMeadowsweetViewShortcut && !isDeerAnimShortcut)
          || event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey
          || event.altKey || event.target.closest?.('textarea, select, input, [contenteditable]')) return
      event.preventDefault()
      if (isModelShortcut) selectModel({ '1': 'pine', '2': 'birch', '3': 'fern', '4': 'meadowsweet', '5': 'deer' }[event.key])
      else if (isBirchShortcut) selectPattern(key)
      else if (isMeadowsweetViewShortcut) selectMeadowsweetView(key)
      else selectDeerAnim({ J: 'idle', K: 'walk', L: 'run' }[key])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model, selectModel, selectPattern, selectMeadowsweetView, selectDeerAnim])

  return <DevDrawer
    open={open}
    onToggle={onToggle}
    title="Preview"
    meta={<span aria-live="polite">#{seed}</span>}
    ariaLabel="Model preview controls"
    className="preview-drawer"
  >
    <table className="dev-table" aria-label="Vegetation models">
      <tbody>
        {previewModels.map(item => <tr key={item.id}>
          <td>
            <button
              type="button"
              className="dev-row-btn"
              aria-keyshortcuts={item.key}
              aria-pressed={model === item.id}
              onClick={() => selectModel(item.id)}
            >
              <span>{item.label}</span>
              <span className="dev-note" aria-hidden="true">{model === item.id ? '↻' : ''}</span>
            </button>
          </td>
        </tr>)}
      </tbody>
    </table>

    {model === 'birch' && <table className="dev-table" aria-label="Birch growth pattern">
      <tbody>
        {birchPatterns.map(item => <tr key={item.key}>
          <td>
            <button
              type="button"
              className="dev-row-btn"
              aria-keyshortcuts={item.key}
              aria-pressed={pattern === item.key}
              onClick={() => selectPattern(item.key)}
            >
              <span>{item.label}</span>
            </button>
          </td>
        </tr>)}
      </tbody>
    </table>}

    {model === 'fern' && <div className="dev-inline-btns dev-section" role="group" aria-label="Fern leaflet detail">
      <button type="button" aria-pressed={fernDetail === 'primary'} onClick={() => selectFernDetail('primary')}>Primary</button>
      <button type="button" aria-pressed={fernDetail === 'secondary'} onClick={() => selectFernDetail('secondary')}>Secondary</button>
    </div>}

    {model === 'meadowsweet' && <table className="dev-table" aria-label="Meadowsweet component view">
      <tbody>
        {meadowsweetViews.map(item => <tr key={item.key}>
          <td>
            <button
              type="button"
              className="dev-row-btn"
              aria-keyshortcuts={item.key}
              aria-pressed={meadowsweetView === item.key}
              onClick={() => selectMeadowsweetView(item.key)}
            >
              <span>{item.label}</span>
            </button>
          </td>
        </tr>)}
      </tbody>
    </table>}

    {model === 'deer' && <table className="dev-table" aria-label="Deer animation">
      <tbody>
        {deerAnims.map(item => <tr key={item.key}>
          <td>
            <button
              type="button"
              className="dev-row-btn"
              aria-keyshortcuts={item.key}
              aria-pressed={deerAnim === item.id}
              onClick={() => selectDeerAnim(item.id)}
            >
              <span>{item.label}</span>
            </button>
          </td>
        </tr>)}
      </tbody>
    </table>}

    <div className="dev-actions">
      <button type="button" onClick={back}>Camera</button>
    </div>
  </DevDrawer>
}
