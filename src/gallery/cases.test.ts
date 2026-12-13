import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GALLERY } from './cases'

const root = new URL('../../', import.meta.url)
describe('gallery', () => {
  it('has unique ids and every referenced study and scenario file exists', () => {
    expect(new Set(GALLERY.map(c => c.id)).size).toBe(GALLERY.length)
    for (const c of GALLERY) {
      if (c.study) expect(existsSync(new URL(c.study, root)), c.study).toBe(true)
      if (c.file) expect(existsSync(new URL('public/' + c.file, root)), c.file).toBe(true)
      expect(c.open.length).toBeGreaterThan(0)
    }
  })
})
