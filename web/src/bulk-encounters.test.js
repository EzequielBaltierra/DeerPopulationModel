import assert from 'node:assert/strict'
import test from 'node:test'
import { captureMetadata, groupCaptures, readJpegCapture, selectEncounterFrames, encounterCsv } from './bulk-encounters.js'

test('EXIF original capture time is decoded from JPEG metadata', () => {
  const bytes = new Uint8Array(70)
  const d = new DataView(bytes.buffer)
  const text = new TextEncoder()
  d.setUint16(0, 0xffd8)
  d.setUint16(2, 0xffe1)
  d.setUint16(4, 64)
  bytes.set(text.encode('Exif\0\0II'), 6)
  d.setUint16(14, 42, true)
  d.setUint32(16, 8, true)
  d.setUint16(20, 1, true)
  d.setUint16(22, 0x8769, true)
  d.setUint16(24, 4, true)
  d.setUint32(26, 1, true)
  d.setUint32(30, 26, true)
  d.setUint16(38, 1, true)
  d.setUint16(40, 0x9003, true)
  d.setUint16(42, 2, true)
  d.setUint32(44, 20, true)
  d.setUint32(48, 40, true)
  const valid = new Uint8Array(72)
  valid.set(bytes)
  valid.set(text.encode('2024:04:26 14:02:00\0'), 52)
  new DataView(valid.buffer).setUint16(4, 68)
  assert.equal(readJpegCapture(valid.buffer).time, Date.UTC(2024, 3, 26, 14, 2))
})

test('timestamped files group chronologically without mixing cameras and score at most three frames', async () => {
  const files = [
    'west_20240426_140010.jpg', 'east_20240426_140040.jpg', 'east_20240426_140000.jpg',
    'east_20240426_140020.jpg', 'east_20240426_140050.jpg', 'east_20240426_140400.jpg', 'untimed.jpg',
  ].map(name => new File([], name, { lastModified: 10000 }))
  const captures = await Promise.all(files.map(file => captureMetadata(file, false)))
  const groups = groupCaptures(captures, 90)
  assert.deepEqual(groups.map(group => [group.camera, group.captures.length]), [['east', 4], ['west', 1], ['east', 1]])
  const frames = selectEncounterFrames(groups[0].captures)
  assert.deepEqual(frames.map(frame => frame.file.name), [files[2].name, files[3].name, files[4].name])
  assert.equal(captures.at(-1).time, null)
  assert.equal((await captureMetadata(files.at(-1), true)).source, 'File modified')
  assert.match(encounterCsv([{ ...groups[0], camera: '=unsafe', frames, result: { score: 0.9, threshold: 0.8, detected: true } }]), /"'=unsafe".*"Deer detected"/)
})
