import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { enrichRadar } from './radar-ai.mjs'
import { AppError } from './errors.mjs'
const SOURCE = 'https://codeforces.com/api/contest.list'
export function openRadar(directory = process.env.DATA_DIR ?? '.data') {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(resolve(directory, 'radar.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS opportunities (id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, date TEXT, status TEXT NOT NULL, source TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_enrichment (id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, payload TEXT, status TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_limits (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL, scans INTEGER NOT NULL, last_scan INTEGER NOT NULL);
    INSERT OR IGNORE INTO radar_limits VALUES (1, '', 0, 0);
    CREATE TABLE IF NOT EXISTS scan_state (id INTEGER PRIMARY KEY CHECK(id=1), status TEXT, startedAt TEXT, finishedAt TEXT, error TEXT);
    INSERT OR IGNORE INTO scan_state VALUES (1,'idle',NULL,NULL,NULL);
    UPDATE scan_state SET status='error', error='Scan interrupted' WHERE status='running';`)
  let running = false
  const hash = row => createHash('sha256').update(JSON.stringify([row.title,row.url,row.date,row.status,row.source])).digest('hex')
  const read = () => ({ items: db.prepare(`SELECT o.*, e.content_hash, e.payload, e.status AS enrichment_status, e.updated_at FROM opportunities o LEFT JOIN radar_enrichment e ON e.id=o.id ORDER BY o.date ASC`).all().map(({content_hash,payload,enrichment_status,updated_at,...row}) => ({...row, enrichment: content_hash && content_hash === hash(row) ? {status:enrichment_status,updatedAt:updated_at,source:SOURCE,contentHash:content_hash,suggestion:payload ? JSON.parse(payload) : null} : null})), scan: db.prepare('SELECT status, startedAt, finishedAt, error FROM scan_state WHERE id=1').get() })
  return { read, async scan() {
    if (running) return read()
    const now = Date.now(), day = new Date(now).toISOString().slice(0,10)
    db.exec('BEGIN IMMEDIATE')
    try {
      const limit = db.prepare('SELECT * FROM radar_limits WHERE id=1').get(), count = limit.day === day ? limit.scans : 0
      if (now - limit.last_scan < 300000 || count >= 24) throw new AppError(429,'SCAN_LIMIT','Scan limit reached. Please try again later.')
      db.prepare('UPDATE radar_limits SET day=?,scans=?,last_scan=? WHERE id=1').run(day,count+1,now)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    running = true
    db.prepare("UPDATE scan_state SET status='running', startedAt=?, finishedAt=NULL, error=NULL WHERE id=1").run(new Date().toISOString())
    try {
      const response = await fetch(SOURCE,{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}})
      if (!response.ok || !response.body) throw new Error('Source unavailable')
      const reader=response.body.getReader(), chunks=[]; let size=0
      while (true) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>4000000) { await reader.cancel(); throw new Error('Source response too large') } chunks.push(value) }
      const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(payload.status!=='OK'||!Array.isArray(payload.result)) throw new Error('Invalid source response')
      const rows=payload.result.filter(x=>Number.isSafeInteger(x.id)&&typeof x.name==='string'&&Number.isFinite(x.startTimeSeconds)).map(x=>({id:`codeforces:${x.id}`,title:x.name.slice(0,300),url:`https://codeforces.com/contests/${x.id}`,date:new Date(x.startTimeSeconds*1000).toISOString(),status:String(x.phase??'').slice(0,30),source:'Codeforces'}))
      db.exec('BEGIN IMMEDIATE')
      try { const put=db.prepare('INSERT INTO opportunities VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,date=excluded.date,status=excluded.status,source=excluded.source'); for(const x of rows) put.run(x.id,x.title,x.url,x.date,x.status,x.source); db.prepare("UPDATE scan_state SET status='success',finishedAt=?,error=NULL WHERE id=1").run(new Date().toISOString()); db.exec('COMMIT') } catch(error) { db.exec('ROLLBACK'); throw error }
      const candidates=rows.filter(row=>row.date>=new Date().toISOString()).sort((a,b)=>a.date.localeCompare(b.date)).filter(row=>{const prior=db.prepare('SELECT content_hash,status FROM radar_enrichment WHERE id=?').get(row.id); return !prior||prior.content_hash!==hash(row)||prior.status!=='live'}).slice(0,3)
      const results=await Promise.all(candidates.map(async row=>{const raw=`Title: ${row.title}\nSource: ${row.source}\nContest start: ${row.date}\nPhase: ${row.status}\nURL: ${row.url}`; return {row,result:await enrichRadar({raw,title:row.title,org:row.source,items:[]},{fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(12000)})})}}))
      let failed=0
      for(const {row,result} of results) { const status=result.mode==='live'?'live':'error'; if(status==='error') failed++; db.prepare('INSERT INTO radar_enrichment VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content_hash=excluded.content_hash,payload=excluded.payload,status=excluded.status,updated_at=excluded.updated_at').run(row.id,hash(row),status==='live'?JSON.stringify(result):null,status,new Date().toISOString()) }
      if(failed) db.prepare("UPDATE scan_state SET status='partial',error=? WHERE id=1").run(`AI enrichment unavailable for ${failed} contest(s)`)
    } catch { db.prepare("UPDATE scan_state SET status='error',finishedAt=?,error='Could not retrieve Codeforces contests' WHERE id=1").run(new Date().toISOString()) } finally { running=false }
    return read()
  }, close() {db.close()} }
}
