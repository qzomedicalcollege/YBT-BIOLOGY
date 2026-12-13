import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA busy_timeout = 5000');
    const version = this.db.prepare('PRAGMA user_version').get().user_version;
    if (version > 1) throw new Error('Дерекқор нұсқасы жаңа');
    if (!version) this.transaction(() => this.db.exec(readFileSync(new URL('001.sql', import.meta.url), 'utf8')));
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  replace({ subjects, review }) {
    this.transaction(() => {
      this.db.exec('DELETE FROM pool; DELETE FROM review');
      const add = this.db.prepare('INSERT INTO pool VALUES (?, ?)');
      for (const [subject, pool] of Object.entries(subjects)) add.run(subject, JSON.stringify(pool));
      const queue = this.db.prepare('INSERT INTO review VALUES (?, ?, ?, ?)');
      for (const item of review) queue.run(item.subject, item.id, item.location, item.reason);
    });
  }

  pool(subject) {
    return JSON.parse(this.db.prepare('SELECT data FROM pool WHERE subject = ?').get(subject).data);
  }

  known(owner) {
    return Boolean(this.db.prepare('SELECT 1 FROM sessions WHERE owner = ? LIMIT 1').get(owner));
  }

  session(id, owner) {
    const row = this.db.prepare('SELECT data FROM sessions WHERE id = ? AND owner = ?').get(id, owner);
    return row && JSON.parse(row.data);
  }

  insert(s, owner) {
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(s.id, owner, JSON.stringify(s));
  }

  save(s, owner) {
    this.db.prepare('UPDATE sessions SET data = ? WHERE id = ? AND owner = ?').run(JSON.stringify(s), s.id, owner);
  }

  close() { this.db.close(); }
}
