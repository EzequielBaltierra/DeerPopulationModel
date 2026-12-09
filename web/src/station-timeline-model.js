export const STATION_TIMELINE_SKELETAL_SLOTS = 6

export function stepTimelineIndex(current, delta, count) {
  if (!Number.isFinite(count) || count <= 0) return -1
  const next = (Number.isFinite(current) ? current : -1) + delta
  return Math.max(-1, Math.min(count - 1, next))
}

export function formatSequenceStamp(capturedAt, { compact = false } = {}) {
  if (!capturedAt) return '--'
  const text = String(capturedAt).trim().replace('T', ' ')
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/)
  if (!match) return text.slice(0, compact ? 11 : 19)
  const [, year, month, day, time] = match
  if (compact) return time ? `${month}/${day} ${time}` : `${month}/${day}`
  return time ? `${year}-${month}-${day} ${time}` : `${year}-${month}-${day}`
}

function classifyOutcome(scored, detected, referenceLabel) {
  if (!scored) return 'reserved'
  if (referenceLabel) {
    const refDeer = referenceLabel === 'deer'
    if (detected && refDeer) return 'tp'
    if (detected && !refDeer) return 'fp'
    if (!detected && refDeer) return 'fn'
    return 'tn'
  }
  return detected ? 'detected' : 'clear'
}

export function buildStationTimeline(station, payload, evaluations = {}) {
  const history = Array.isArray(payload?.history) ? payload.history : []
  const reserved = Array.isArray(payload?.reserved) ? payload.reserved : []

  const realItems = [
    ...history.map(item => ({ kind: 'history', item })),
    ...reserved.map(item => ({ kind: 'reserved', item })),
  ].sort((a, b) => {
    const timeOrder = (a.item.capturedAt || '').localeCompare(b.item.capturedAt || '')
    return timeOrder || String(a.item.id).localeCompare(String(b.item.id))
  })

  if (!realItems.length) {
    return Array.from({ length: STATION_TIMELINE_SKELETAL_SLOTS }, (_, index) => ({
      id: `${station.sourceId.toLowerCase()}-skel-${String(index + 1).padStart(2, '0')}`,
      index,
      kind: 'skeletal',
      skeletal: true,
      scored: false,
      slotLabel: `S${String(index + 1).padStart(2, '0')}`,
      capturedAt: null,
      frames: null,
      previews: [],
      referenceLabel: null,
      detected: null,
      score: null,
      threshold: null,
      scores: [],
      outcome: 'skeletal',
    }))
  }

  return realItems.map(({ kind, item }, index) => {
    const liveEval = kind === 'reserved' ? evaluations[item.id] ?? null : null
    const scoredItem = kind === 'history' ? item : liveEval
    const scored = Boolean(scoredItem && typeof scoredItem.detected === 'boolean')
    const detected = scored ? Boolean(scoredItem.detected) : null
    const referenceLabel = item.referenceLabel ?? null
    return {
      id: item.id,
      index,
      kind,
      skeletal: false,
      scored,
      slotLabel: `#${String(index + 1).padStart(2, '0')}`,
      capturedAt: item.capturedAt ?? null,
      frames: item.frames ?? (Array.isArray(item.previews) ? item.previews.length : 0),
      previews: Array.isArray(item.previews) ? item.previews : [],
      referenceLabel,
      equipmentIds: item.equipmentIds ?? [],
      detected,
      score: scored && typeof scoredItem.score === 'number' ? scoredItem.score : null,
      threshold: scored && typeof scoredItem.threshold === 'number' ? scoredItem.threshold : null,
      scores: scored && Array.isArray(scoredItem.scores) ? scoredItem.scores : [],
      outcome: classifyOutcome(scored, detected, referenceLabel),
    }
  })
}

export function summarizeStationEncounters(station, payload, evaluations = {}) {
  const timeline = buildStationTimeline(station, payload, evaluations)
  const real = timeline.filter(entry => !entry.skeletal)
  const reference = { deer: 0, other_animal: 0, empty: 0 }
  const outcomes = { tp: 0, fp: 0, fn: 0, tn: 0 }

  if (!real.length) {
    return {
      isSkeletal: true,
      stationId: station.id,
      sourceId: station.sourceId,
      total: 0,
      historyCount: 0,
      reservedCount: 0,
      scored: 0,
      pending: 0,
      detected: 0,
      clear: 0,
      reference,
      outcomes,
      accuracy: null,
      detectionRate: null,
      meanScore: null,
      threshold: null,
      firstAt: null,
      lastAt: null,
    }
  }

  let historyCount = 0
  let reservedCount = 0
  let scored = 0
  let pending = 0
  let detected = 0
  let clear = 0
  let scoreSum = 0
  let scoreCount = 0
  let threshold = null
  let firstAt = null
  let lastAt = null

  for (const entry of real) {
    if (entry.kind === 'history') historyCount++
    else reservedCount++

    if (entry.capturedAt) {
      if (!firstAt || entry.capturedAt < firstAt) firstAt = entry.capturedAt
      if (!lastAt || entry.capturedAt > lastAt) lastAt = entry.capturedAt
    }
    if (entry.referenceLabel && entry.referenceLabel in reference) {
      reference[entry.referenceLabel]++
    }
    if (entry.scored) {
      scored++
      if (entry.detected) detected++
      else clear++
      if (typeof entry.score === 'number') {
        scoreSum += entry.score
        scoreCount++
      }
      if (threshold === null && typeof entry.threshold === 'number') {
        threshold = entry.threshold
      }
      if (entry.outcome in outcomes) {
        outcomes[entry.outcome]++
      }
    } else {
      pending++
    }
  }

  const annotatedScored = outcomes.tp + outcomes.fp + outcomes.fn + outcomes.tn
  return {
    isSkeletal: false,
    stationId: station.id,
    sourceId: station.sourceId,
    total: real.length,
    historyCount,
    reservedCount,
    scored,
    pending,
    detected,
    clear,
    reference,
    outcomes,
    accuracy: annotatedScored ? (outcomes.tp + outcomes.tn) / annotatedScored : null,
    detectionRate: scored ? detected / scored : null,
    meanScore: scoreCount ? scoreSum / scoreCount : null,
    threshold,
    firstAt,
    lastAt,
  }
}

