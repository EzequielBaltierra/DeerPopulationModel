import assert from 'node:assert/strict'
import test from 'node:test'
import {
  STATION_TIMELINE_SKELETAL_SLOTS,
  buildStationTimeline,
  formatSequenceStamp,
  stepTimelineIndex,
  summarizeStationEncounters,
} from './station-timeline-model.js'

const sampleStation = {
  id: 'Station 01',
  name: 'Shoreline birch',
  sourceId: 'MA0399',
  equipment: ['0399'],
}

test('empty or missing station payloads build skeletal timeline slots and stats', () => {
  const slots = buildStationTimeline(sampleStation, null)
  assert.equal(slots.length, STATION_TIMELINE_SKELETAL_SLOTS)
  assert.equal(slots.every(slot => slot.skeletal && slot.outcome === 'skeletal'), true)

  const summary = summarizeStationEncounters(sampleStation, { station: 'MA0405', history: [], reserved: [] })
  assert.equal(summary.isSkeletal, true)
  assert.equal(summary.total, 0)
  assert.equal(summary.accuracy, null)
})

test('timeline merges history and reserved chronologically and updates stats after evaluation', () => {
  const payload = {
    station: 'MA0399',
    history: [
      {
        id: 'ma0399-003',
        capturedAt: '2020-09-10 08:15:00',
        frames: 3,
        previews: ['./p1', './p2', './p3'],
        referenceLabel: 'deer',
        score: 0.91,
        threshold: 0.5,
        detected: true,
        scores: [0.4, 0.91, 0.88],
      },
      {
        id: 'ma0399-001',
        capturedAt: '2020-09-01 06:00:00',
        frames: 2,
        previews: [],
        referenceLabel: 'empty',
        score: 0.62,
        threshold: 0.5,
        detected: true,
        scores: [0.62, 0.1],
      },
    ],
    reserved: [
      {
        id: 'ma0399-002',
        capturedAt: '2020-09-05 19:20:00',
        frames: 3,
        previews: ['./r1'],
      },
    ],
  }

  const initial = buildStationTimeline(sampleStation, payload)
  assert.deepEqual(initial.map(entry => entry.id), ['ma0399-001', 'ma0399-002', 'ma0399-003'])
  assert.deepEqual(initial.map(entry => entry.outcome), ['fp', 'reserved', 'tp'])

  const summaryBefore = summarizeStationEncounters(sampleStation, payload)
  assert.equal(summaryBefore.isSkeletal, false)
  assert.equal(summaryBefore.total, 3)
  assert.equal(summaryBefore.scored, 2)
  assert.equal(summaryBefore.pending, 1)
  assert.equal(summaryBefore.outcomes.tp, 1)
  assert.equal(summaryBefore.outcomes.fp, 1)
  assert.equal(summaryBefore.accuracy, 0.5)
  assert.equal(summaryBefore.firstAt, '2020-09-01 06:00:00')
  assert.equal(summaryBefore.lastAt, '2020-09-10 08:15:00')

  const evaluations = {
    'ma0399-002': { detected: false, score: 0.14, threshold: 0.5, scores: [0.14] },
  }
  const updated = buildStationTimeline(sampleStation, payload, evaluations)
  assert.equal(updated[1].outcome, 'clear')
  assert.equal(updated[1].scored, true)

  const summaryAfter = summarizeStationEncounters(sampleStation, payload, evaluations)
  assert.equal(summaryAfter.scored, 3)
  assert.equal(summaryAfter.pending, 0)
  assert.equal(summaryAfter.clear, 1)
})

test('timeline arrow stepping clamps between overview (-1) and final sequence', () => {
  assert.equal(stepTimelineIndex(-1, -1, 5), -1)
  assert.equal(stepTimelineIndex(-1, 1, 5), 0)
  assert.equal(stepTimelineIndex(0, -1, 5), -1)
  assert.equal(stepTimelineIndex(4, 1, 5), 4)
  assert.equal(stepTimelineIndex(2, 1, 0), -1)
  assert.equal(formatSequenceStamp('2020-09-14T06:42:10', { compact: true }), '09/14 06:42')
  assert.equal(formatSequenceStamp(null), '--')
})
