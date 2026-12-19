import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openRadar } from '../../server/radar.mjs'

test('Radar preserves source records, upserts by ID, and reports source failures', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'judge-radar-'))
  const originalFetch = globalThis.fetch
  const radar = openRadar(directory)
  try {
    let title = 'Original contest'
    globalThis.fetch = async () => Response.json({ status: 'OK', result: [{ id: 42, name: title, startTimeSeconds: 1600000000, phase: 'FINISHED' }] })
    let result = await radar.scan()
    assert.equal(result.scan.status, 'success')
    assert.equal(result.items.length, 1)
    assert.equal(result.items[0].url, 'https://codeforces.com/contests/42')
    await assert.rejects(radar.scan(), { code: 'SCAN_LIMIT' })
    const clock = new DatabaseSync(join(directory, 'radar.sqlite'))
    const allowNextScan = () => clock.exec('UPDATE radar_limits SET last_scan=0 WHERE id=1')
    allowNextScan()
    title = 'Updated contest'
    result = await radar.scan()
    assert.equal(result.items.length, 1)
    assert.equal(result.items[0].title, title)
    allowNextScan()
    clock.close()
    globalThis.fetch = async () => { throw new Error('unavailable') }
    result = await radar.scan()
    assert.equal(result.scan.status, 'error')
    assert.equal(result.items[0].title, title)
  } finally {
    globalThis.fetch = originalFetch
    radar.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
