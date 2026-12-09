import React, { useCallback, useEffect, useRef, useState } from 'react'
import { BurstPreview } from './model-panels.jsx'

export function useStationCaptures(station) {
  const [state, setState] = useState({
    sourceId: station?.sourceId ?? null,
    data: null,
    apiStatus: 'loading',
    evaluations: {},
    evaluatingId: null,
    evalError: '',
  })
  const scoring = useRef(null)

  useEffect(() => {
    const sourceId = station?.sourceId ?? null
    scoring.current?.abort()
    if (!sourceId) return undefined

    const controller = new AbortController()
    setState({
      sourceId,
      data: null,
      apiStatus: 'loading',
      evaluations: {},
      evaluatingId: null,
      evalError: '',
    })

    fetch('./api/stations/' + encodeURIComponent(sourceId), { signal: controller.signal })
      .then(response => {
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
          throw new Error('Local capture API unavailable')
        }
        return response.json()
      })
      .then(payload => {
        if (!controller.signal.aborted) {
          setState(prev => (prev.sourceId === sourceId ? { ...prev, data: payload, apiStatus: 'ready' } : prev))
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState(prev => (prev.sourceId === sourceId ? { ...prev, data: null, apiStatus: 'unavailable' } : prev))
        }
      })

    return () => {
      controller.abort()
      scoring.current?.abort()
    }
  }, [station?.sourceId])

  const evaluateSequence = useCallback(async captureId => {
    if (!captureId) return
    scoring.current?.abort()
    const controller = new AbortController()
    scoring.current = controller
    const form = new FormData()
    form.set('example', captureId)
    setState(prev => ({ ...prev, evaluatingId: captureId, evalError: '' }))
    try {
      const response = await fetch('./api/evaluate', { method: 'POST', body: form, signal: controller.signal })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Start the local inference server to score captures.')
      }
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Evaluation failed.')
      if (!controller.signal.aborted) {
        setState(prev => ({
          ...prev,
          evaluatingId: null,
          evaluations: { ...prev.evaluations, [captureId]: payload },
        }))
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setState(prev => ({ ...prev, evaluatingId: null, evalError: error.message }))
      }
    }
  }, [])

  return {
    data: state.sourceId === station?.sourceId ? state.data : null,
    apiStatus: state.sourceId === station?.sourceId ? state.apiStatus : 'loading',
    evaluations: state.sourceId === station?.sourceId ? state.evaluations : {},
    evaluatingId: state.sourceId === station?.sourceId ? state.evaluatingId : null,
    evalError: state.sourceId === station?.sourceId ? state.evalError : '',
    evaluateSequence,
  }
}

export function StationBurstThumbnail({ sequence }) {
  if (!sequence?.previews?.length) return null
  return <div className="station-timeline-thumb">
    <BurstPreview key={sequence.id} example={sequence} />
  </div>
}
