/** Serializes results away from the main thread, in pieces so no single huge string is built. */
import { exportParts } from './exports'
import type { ExportRequest } from './exports'

self.onmessage = ({ data }: MessageEvent<ExportRequest>) => {
  try { self.postMessage({ blob: new Blob(exportParts(data), { type: data.mime }) }) }
  catch { self.postMessage({ error: 'The export is too large for this browser. Reduce the grid or population.' }) }
}
