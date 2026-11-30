// Persistent sample / DJ tool library backed by SQLite (node:sqlite, built
// into the Node runtime shipped with Electron; no native add-on required).
const path = require('node:path');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');

const CATEGORIES = [
  'Intro Tools',
  'Outro Tools',
  'Break Tools',
  'Drum Loops',
  'Kick Loops',
  'Tribal Loops',
  'Percussion Loops',
  'Bass Loops',
  'Vocal Samples',
  'Synth Loops',
  'FX',
  'Recorded Performances',
  'Custom Collections',
];
const SORT = {
  name: 'name COLLATE NOCASE',
  bpm: 'bpm',
  key: 'key',
  duration: 'duration',
  created: 'created',
  used: 'last_used',
  category: 'category',
};
const AUDIO_EXT = /\.(mp3|wav|flac|aiff?|m4a|ogg)$/i;
const FIELDS = [
  'name',
  'category',
  'tags',
  'color',
  'favorite',
  'bpm',
  'key',
  'duration',
  'bars',
  'artist',
  'track',
  'source_path',
];

function str(v, max = 500) {
  return v === undefined || v === null ? '' : String(v).slice(0, max);
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

class Library {
  constructor(file) {
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS samples (
        id INTEGER PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'Custom Collections',
        tags TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '',
        favorite INTEGER NOT NULL DEFAULT 0,
        bpm REAL NOT NULL DEFAULT 0,
        key TEXT NOT NULL DEFAULT '',
        duration REAL NOT NULL DEFAULT 0,
        bars REAL NOT NULL DEFAULT 0,
        artist TEXT NOT NULL DEFAULT '',
        track TEXT NOT NULL DEFAULT '',
        source_path TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT '',
        last_used TEXT NOT NULL DEFAULT '',
        use_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_samples_category ON samples(category);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      INSERT OR IGNORE INTO meta(key, value) VALUES ('schema', '1');
    `);
  }

  close() {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }

  normalize(e) {
    return {
      name: str(e.name, 200),
      category: CATEGORIES.includes(e.category) ? e.category : 'Custom Collections',
      tags: str(e.tags, 300),
      color: /^#[0-9a-f]{6}$/i.test(e.color || '') ? e.color : '',
      favorite: e.favorite ? 1 : 0,
      bpm: num(e.bpm),
      key: str(e.key, 12),
      duration: num(e.duration),
      bars: num(e.bars),
      artist: str(e.artist, 200),
      track: str(e.track, 200),
      source_path: str(e.source_path, 1000),
    };
  }

  add(entry) {
    if (typeof entry?.path !== 'string' || !AUDIO_EXT.test(entry.path))
      throw new Error('Ungültiger Bibliothekseintrag');
    const e = this.normalize({ name: path.parse(entry.path).name, ...entry });
    this.db
      .prepare(
        `INSERT INTO samples (path, ${FIELDS.join(', ')}, created) VALUES (?, ${FIELDS.map(() => '?').join(', ')}, ?)
      ON CONFLICT(path) DO UPDATE SET ${
        FIELDS.filter((f) => Object.hasOwn(entry, f))
          .map((f) => `${f} = excluded.${f}`)
          .join(', ') || 'path=excluded.path'
      }`,
      )
      .run(path.resolve(entry.path), ...FIELDS.map((f) => e[f]), new Date().toISOString());
    return this.db.prepare('SELECT * FROM samples WHERE path = ?').get(path.resolve(entry.path));
  }

  update(id, patch) {
    const row = this.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(id));
    if (!row) throw new Error('Eintrag nicht gefunden');
    const e = this.normalize({ ...row, ...patch });
    const keys = FIELDS.filter((f) => f in (patch || {}));
    if (keys.length)
      this.db
        .prepare(`UPDATE samples SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
        .run(...keys.map((k) => e[k]), Number(id));
    return this.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(id));
  }

  remove(id) {
    this.db.prepare('DELETE FROM samples WHERE id = ?').run(Number(id));
  }

  get(id) {
    return this.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(id)) || null;
  }

  touch(id) {
    this.db
      .prepare('UPDATE samples SET use_count = use_count + 1, last_used = ? WHERE id = ?')
      .run(new Date().toISOString(), Number(id));
  }

  // Paged query so large libraries are loaded lazily.
  list({
    search = '',
    category = '',
    favorite = false,
    sort = 'name',
    desc = false,
    limit = 100,
    offset = 0,
    bpmMin = 0,
    bpmMax = 0,
  } = {}) {
    const where = [],
      args = [];
    if (search) {
      where.push('(name LIKE ? OR tags LIKE ? OR artist LIKE ? OR track LIKE ? OR key LIKE ?)');
      const q =
        '%' +
        String(search)
          .slice(0, 100)
          .replace(/[%_]/g, (m) => '\\' + m) +
        '%';
      args.push(q, q, q, q, q);
    }
    if (category && CATEGORIES.includes(category)) {
      where.push('category = ?');
      args.push(category);
    }
    if (favorite) where.push('favorite = 1');
    if (bpmMin > 0) {
      where.push('bpm >= ?');
      args.push(Number(bpmMin));
    }
    if (bpmMax > 0) {
      where.push('bpm <= ?');
      args.push(Number(bpmMax));
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ').replace(/LIKE \?/g, "LIKE ? ESCAPE '\\'") : '';
    const order = SORT[sort] || SORT.name;
    const lim = Math.max(1, Math.min(500, Number(limit) || 100)),
      off = Math.max(0, Number(offset) || 0);
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM samples ${w}`).get(...args).n;
    const rows = this.db
      .prepare(
        `SELECT * FROM samples ${w} ORDER BY ${order} ${desc ? 'DESC' : 'ASC'}, id ASC LIMIT ? OFFSET ?`,
      )
      .all(...args, lim, off);
    for (const r of rows) r.missing = !fsSync.existsSync(r.path);
    return { total, rows };
  }

  // Move metadata when a sample directory was relocated on disk.
  relocate(oldDir, newDir) {
    const from = path.resolve(oldDir),
      to = path.resolve(newDir);
    const rows = this.db.prepare('SELECT id, path FROM samples').all();
    const upd = this.db.prepare('UPDATE OR IGNORE samples SET path = ? WHERE id = ?');
    let moved = 0;
    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        if (r.path.toLowerCase().startsWith(from.toLowerCase() + path.sep)) {
          const next = path.join(to, r.path.slice(from.length + 1));
          if (upd.run(next, r.id).changes) moved++;
        }
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return moved;
  }

  // Register audio files below `dir` without copying them.
  async scan(dir, category = 'Custom Collections', limit = 5000) {
    const found = [];
    const walk = async (d, depth) => {
      if (depth > 6 || found.length >= limit) return;
      let entries;
      try {
        entries = await fs.readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (found.length >= limit) return;
        const full = path.join(d, e.name);
        if (e.isDirectory()) await walk(full, depth + 1);
        else if (e.isFile() && AUDIO_EXT.test(e.name)) found.push(full);
      }
    };
    await walk(path.resolve(dir), 0);
    const ins = this.db.prepare(
      'INSERT OR IGNORE INTO samples (path, name, category, created) VALUES (?, ?, ?, ?)',
    );
    let added = 0;
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      for (const f of found) {
        const sub = path.relative(path.resolve(dir), path.dirname(f)).split(path.sep)[0];
        const cat = CATEGORIES.find((c) => c.toLowerCase() === (sub || '').toLowerCase()) || category;
        if (ins.run(f, path.parse(f).name, cat, now).changes) added++;
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return { found: found.length, added };
  }
}

module.exports = { Library, CATEGORIES };
