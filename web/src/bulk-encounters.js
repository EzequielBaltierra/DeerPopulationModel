const filenameTime = /(?:^|[^0-9])(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[T _-](\d{2})[:_-]?(\d{2})[:_-]?(\d{2})(?!\d)/
const exifTime = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/

function cameraTime(parts) {
  if (!parts) return null
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number)
  const time = Date.UTC(year, month - 1, day, hour, minute, second)
  const date = new Date(time)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day && hour < 24 && minute < 60 && second < 60 ? time : null
}

// Read the EXIF TIFF directories in a JPEG APP1 segment. Treat camera times as
// wall-clock values so the viewer's time zone does not move captures between dates.
export function readJpegCapture(buffer) {
  const data = new DataView(buffer)
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) return {}
  for (let offset = 2; offset + 4 <= data.byteLength;) {
    if (data.getUint8(offset++) !== 0xff) break
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++
    if (offset + 3 > data.byteLength) break
    const marker = data.getUint8(offset++)
    if (marker === 0xda || marker === 0xd9) break
    const size = data.getUint16(offset)
    const end = offset + size
    if (size < 2 || end > data.byteLength) break
    const start = offset + 2
    if (marker !== 0xe1 || size < 16 || data.getUint32(start) !== 0x45786966 || data.getUint16(start + 4) !== 0) {
      offset = end
      continue
    }
    const base = start + 6
    const byteOrder = data.getUint16(base)
    if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return {}
    const little = byteOrder === 0x4949
    const short = i => data.getUint16(i, little)
    const long = i => data.getUint32(i, little)
    if (short(base + 2) !== 42) return {}
    function directory(relative) {
      const at = base + relative
      if (at + 2 > end) return new Map()
      const entries = new Map()
      for (let i = 0, entry = at + 2; i < short(at) && entry + 12 <= end; i++, entry += 12) {
        const tag = short(entry)
        const type = short(entry + 2)
        const count = long(entry + 4)
        if (type === 4 && count === 1) entries.set(tag, long(entry + 8))
        if (type !== 2 || !count || count > 128) continue
        const textAt = count <= 4 ? entry + 8 : base + long(entry + 8)
        if (textAt + count > end) continue
        const text = new Uint8Array(buffer, textAt, count)
        entries.set(tag, new TextDecoder().decode(text).split('\0')[0].trim())
      }
      return entries
    }
    const main = directory(long(base + 4))
    const exif = main.has(0x8769) ? directory(main.get(0x8769)) : new Map()
    const original = exif.get(0x9003)
    const digitized = exif.get(0x9004)
    const timestamp = typeof original === 'string' ? original : typeof digitized === 'string' ? digitized : ''
    const serial = exif.get(0xa431)
    return { time: cameraTime(timestamp.match(exifTime)), serial: typeof serial === 'string' ? serial : '' }
  }
  return {}
}

export async function captureMetadata(file, allowModified) {
  const exif = readJpegCapture(await file.slice(0, 256 * 1024).arrayBuffer())
  const match = file.name.match(filenameTime)
  const filename = cameraTime(match)
  const time = exif.time ?? filename ?? (allowModified && file.lastModified > 0 ? file.lastModified : null)
  const source = exif.time != null ? 'EXIF' : filename != null ? 'Filename' : time != null ? 'File modified' : ''
  const folder = file.webkitRelativePath?.split('/').slice(0, -1).join('/') || ''
  const prefix = match ? file.name.slice(0, match.index).replace(/[-_. ]+$/, '') : ''
  const camera = [folder, exif.serial || prefix].filter(Boolean).join(' / ') || 'Unspecified camera'
  return { file, time, camera, source }
}

export function groupCaptures(captures, gapSeconds) {
  const byCamera = Map.groupBy(captures.filter(row => row.time !== null), row => row.camera)
  const groups = []
  for (const [camera, rows] of byCamera) {
    rows.sort((a, b) => a.time - b.time || a.file.name.localeCompare(b.file.name))
    let group
    for (const row of rows) {
      if (!group || row.time - group.end > gapSeconds * 1000) {
        group = { camera, start: row.time, end: row.time, captures: [] }
        groups.push(group)
      }
      group.end = row.time
      group.captures.push(row)
    }
  }
  groups.sort((a, b) => a.start - b.start || a.camera.localeCompare(b.camera))
  return groups
}

export function selectEncounterFrames(captures) {
  if (captures.length <= 3) return captures
  return [captures[0], captures[Math.floor((captures.length - 1) / 2)], captures.at(-1)]
}

export function formatCaptureTime(time) {
  return new Date(time).toISOString().slice(0, 19).replace('T', ' ')
}

export function encounterCsv(results) {
  const quote = value => {
    const text = String(value ?? '')
    const safe = /^[\s]*[=+\-@]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const rows = [
    ['Camera', 'Start', 'End', 'Photos', 'Scored frames', 'Timestamp source', 'Decision', 'Deer score', 'Cutoff', 'Error'],
    ...results.map(row => [
      row.camera, formatCaptureTime(row.start), formatCaptureTime(row.end), row.captures.length,
      row.frames.map(item => item.file.name).join(' | '),
      [...new Set(row.captures.map(item => item.source))].join(' | '),
      row.result ? (row.result.detected ? 'Deer detected' : 'Deer not detected') : 'Failed',
      row.result?.score, row.result?.threshold, row.error,
    ]),
  ]
  return rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n'
}
