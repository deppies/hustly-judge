import { AppError } from '../server/errors.mjs';

const DAY = 86_400_000;
const CHUNK = 256 * 1024;
const SESSION_LIMIT = 300;
const BYTE_LIMIT = 8 * 1024 * 1024;
const DEMO_BYTE_LIMIT = 200 * 1024 * 1024;
// Two 35s provider attempts plus retry delay and D1 overhead must fit inside the lease.
const AI_LEASE_MS = 90_000;
const AI_RESULT_MS = 60 * 60_000;
const CURRENT_GENERATION = `SELECT 1 FROM sessions WHERE id = ? AND expires > ?
  AND COALESCE(json_extract(state, '$.generation'), 'original') = ?`;

function sessionConflict() {
  return new AppError(409, 'SESSION_CONFLICT', 'Phiên đã thay đổi. Hãy tải lại và thử lại.');
}

export function edgeStore(db) {
  const sql = (statement, ...params) => db.prepare(statement).bind(...params);
  return {
    async get(id) {
      if (!/^[0-9a-f]{64}$/u.test(id ?? '')) return undefined;
      const row = await sql('SELECT expires, version, state FROM sessions WHERE id = ? AND expires > ?', id, Date.now()).first();
      return row && { ...row, state: JSON.parse(row.state) };
    },
    async create(state) {
      const now = Date.now();
      const id = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
      const [, , created] = await db.batch([
        sql('DELETE FROM sessions WHERE expires <= ?', now),
        sql('DELETE FROM counters WHERE expires <= ?', now),
        sql('INSERT INTO sessions (id, expires, state) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM sessions) < ?', id, now + DAY, JSON.stringify(state), SESSION_LIMIT),
      ]);
      if (!created.meta.changes) throw new AppError(503, 'SESSION_LIMIT', 'Demo đã đủ số phiên. Hãy thử lại sau.');
      return id;
    },
    async save(id, state, { expectedVersion, addFiles = [], removeFiles = [], reset = false } = {}) {
      const now = Date.now();
      const current = await sql('SELECT version, bytes FROM sessions WHERE id = ? AND expires > ?', id, now).first();
      if (current?.version !== expectedVersion) throw sessionConflict();
      let size = reset ? 0 : current.bytes;
      if (!reset && removeFiles.length) {
        for (const key of new Set(removeFiles)) {
          const row = await sql('SELECT COALESCE(SUM(length(bytes)), 0) AS size FROM documents WHERE session_id = ? AND id = ?', id, key).first();
          size -= row.size;
        }
      }
      size += addFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (size > BYTE_LIMIT) throw new AppError(413, 'STORAGE_LIMIT', 'Phiên đã vượt giới hạn lưu tài liệu.');
      const growth = size - current.bytes;
      const capacity = ' AND (SELECT COALESCE(SUM(bytes), 0) FROM sessions WHERE expires > ?) + ? <= ?';
      const capacityParams = growth > 0 ? [now, growth, DEMO_BYTE_LIMIT] : [];
      const capacityClause = growth > 0 ? capacity : '';
      const guard = `EXISTS (SELECT 1 FROM sessions WHERE id = ? AND version = ? AND expires > ?)${capacityClause}`;
      const match = [id, expectedVersion, now, ...capacityParams];
      const batch = [];
      if (reset) {
        batch.push(sql(`DELETE FROM documents WHERE session_id = ? AND ${guard}`, id, ...match));
        batch.push(sql(`DELETE FROM ai_operations WHERE session_id = ? AND ${guard}`, id, ...match));
      }
      else for (const key of new Set(removeFiles)) {
        batch.push(sql(`DELETE FROM documents WHERE session_id = ? AND id = ? AND ${guard}`, id, key, ...match));
      }
      for (const { id: fileId, bytes } of addFiles) {
        for (let offset = 0; offset < bytes.byteLength; offset += CHUNK) {
          const chunk = Uint8Array.from(bytes.subarray(offset, offset + CHUNK));
          batch.push(sql(`INSERT INTO documents SELECT ?, ?, ?, ? WHERE ${guard}`, id, fileId, offset / CHUNK, chunk.buffer, ...match));
        }
      }
      batch.push(sql(`UPDATE sessions SET state = ?, bytes = ?, version = version + 1 WHERE id = ? AND version = ? AND expires > ?${capacityClause}`, JSON.stringify(state), size, ...match));
      const results = await db.batch(batch);
      if (!results.at(-1).meta.changes) {
        if (growth > 0 && (await sql('SELECT version FROM sessions WHERE id = ? AND expires > ?', id, now).first())?.version === expectedVersion) {
          throw new AppError(503, 'DEMO_STORAGE_LIMIT', 'Kho PDF demo đã đầy. Thử lại sau khi phiên cũ hết hạn.');
        }
        throw sessionConflict();
      }
      return expectedVersion + 1;
    },
    async file(id, key) {
      const { results } = await sql('SELECT bytes FROM documents WHERE session_id = ? AND id = ? ORDER BY part', id, key).all();
      return results.length ? Buffer.concat(results.map((row) => Buffer.from(row.bytes))) : undefined;
    },
    async reserveDaily(key, limit) {
      const day = Math.floor(Date.now() / DAY);
      const result = await sql(`INSERT INTO counters VALUES (?, 1, ?) ON CONFLICT(key)
        DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count`, `${key}:${day}`, (day + 1) * DAY, limit).first();
      return Boolean(result);
    },
    aiCache(id, generation) {
      return {
        async claim(key) {
          const token = crypto.randomUUID();
          const now = Date.now();
          const active = [id, now, generation];
          const [, , lookup] = await db.batch([
            sql('DELETE FROM ai_operations WHERE expires <= ?', now),
            sql(`INSERT INTO ai_operations (session_id, operation_key, lease, expires)
              SELECT ?, ?, ?, ? WHERE EXISTS (${CURRENT_GENERATION})
              ON CONFLICT(session_id, operation_key) DO NOTHING`, id, key, token, now + AI_LEASE_MS, ...active),
            sql(`SELECT lease, result FROM ai_operations
              WHERE session_id = ? AND operation_key = ? AND EXISTS (${CURRENT_GENERATION})`, id, key, ...active),
          ]);
          const row = lookup.results[0];
          if (!row) throw sessionConflict();
          if (row.lease === token) return { status: 'claimed', token };
          if (row.result !== null) return { status: 'cached', result: JSON.parse(row.result) };
          return { status: 'running' };
        },
        async complete(key, token, result) {
          const now = Date.now();
          const row = await sql(`UPDATE ai_operations SET result = ?, expires = ?
            WHERE session_id = ? AND operation_key = ? AND lease = ? AND expires > ? AND result IS NULL
              AND EXISTS (${CURRENT_GENERATION}) RETURNING lease`,
          JSON.stringify(result), now + AI_RESULT_MS, id, key, token, now, id, now, generation).first();
          if (!row) throw sessionConflict();
        },
        async release(key, token) {
          await sql(`DELETE FROM ai_operations
            WHERE session_id = ? AND operation_key = ? AND lease = ? AND result IS NULL RETURNING lease`, id, key, token).first();
        },
      };
    },
  };
}
