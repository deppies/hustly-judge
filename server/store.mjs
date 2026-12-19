import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AppError } from './errors.mjs'

const DAY = 86_400_000
const SESSION_LIMIT = 100
const FILE_BYTES_LIMIT = 12 * 1024 * 1024

export function openStore(directory = process.env.DATA_DIR ?? '.data') {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(resolve(directory, 'judge.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      expires INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS documents (
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY(session_id, id)
    );
    CREATE TABLE IF NOT EXISTS counters (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      expires INTEGER NOT NULL
    );
  `)

  const sweepSessions = db.prepare('DELETE FROM sessions WHERE expires <= ?')
  const sweepCounters = db.prepare('DELETE FROM counters WHERE expires <= ?')
  const activeCount = db.prepare('SELECT COUNT(*) AS count FROM sessions')
  const add = db.prepare('INSERT INTO sessions (id, expires, state) VALUES (?, ?, ?)')
  const get = db.prepare('SELECT expires, version, state FROM sessions WHERE id = ? AND expires > ?')
  const save = db.prepare('UPDATE sessions SET state = ?, version = version + 1 WHERE id = ? AND expires > ? AND version = ?')
  const clear = db.prepare('DELETE FROM documents WHERE session_id = ?')
  const size = db.prepare('SELECT COALESCE(SUM(length(bytes)), 0) AS size FROM documents WHERE session_id = ?')
  const file = db.prepare('SELECT bytes FROM documents WHERE session_id = ? AND id = ?')
  const saveFile = db.prepare('INSERT INTO documents VALUES (?, ?, ?)')
  const removeFile = db.prepare('DELETE FROM documents WHERE session_id = ? AND id = ?')
  const counter = db.prepare(`
    INSERT INTO counters VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ?
    RETURNING count
  `)

  function transact(action) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = action()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function checkSaved(result) {
    if (!result.changes) {
      throw new AppError(409, 'SESSION_CONFLICT', 'Phiên đã thay đổi. Hãy tải lại và thử lại.')
    }
  }

  function sweep() {
    const now = Date.now()
    sweepSessions.run(now)
    sweepCounters.run(now)
  }

  return {
    sweep,
    get(id) {
      if (!/^[0-9a-f]{64}$/.test(id ?? '')) return undefined
      const row = get.get(id, Date.now())
      return row && { ...row, state: JSON.parse(row.state) }
    },
    create(state) {
      return transact(() => {
        sweep()
        if (activeCount.get().count >= SESSION_LIMIT) {
          throw new AppError(503, 'SESSION_LIMIT', 'Demo đã đủ số phiên. Hãy thử lại sau.')
        }
        const id = randomBytes(32).toString('hex')
        add.run(id, Date.now() + DAY, JSON.stringify(state))
        return id
      })
    },
    save(id, state, { expectedVersion, addFiles = [], removeFiles = [], reset = false } = {}) {
      return transact(() => {
        checkSaved(save.run(JSON.stringify(state), id, Date.now(), expectedVersion))
        if (reset) clear.run(id)
        for (const key of removeFiles) removeFile.run(id, key)
        if (addFiles.length) {
          const total = addFiles.reduce((sum, document) => sum + document.bytes.byteLength, size.get(id).size)
          if (total > FILE_BYTES_LIMIT) {
            throw new AppError(413, 'STORAGE_LIMIT', 'Phiên đã vượt giới hạn lưu tài liệu.')
          }
          for (const document of addFiles) saveFile.run(id, document.id, document.bytes)
        }
        return expectedVersion + 1
      })
    },
    file(id, key) {
      return file.get(id, key)?.bytes
    },
    reserveDaily(key, limit) {
      const now = Date.now()
      const day = Math.floor(now / DAY)
      return Boolean(counter.get(`${key}:${day}`, (day + 1) * DAY, limit))
    },
    close() {
      db.close()
    }
  }
}
