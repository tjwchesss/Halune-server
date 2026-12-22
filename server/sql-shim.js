/**
 * A small better-sqlite3-style synchronous API over Durable Object SQLite storage.
 * The server code calls db.prepare(sql).get/all/run, db.exec and db.transaction.
 */
export function createSqliteShim(sql, storage) {
  const bind = (args) => args.map((value) => (value === undefined ? null : value));

  const rows = (text, args) => sql.exec(text, ...bind(args)).toArray();

  const db = {
    prepare(text) {
      return {
        get: (...args) => rows(text, args)[0],
        all: (...args) => rows(text, args),
        run: (...args) => {
          sql.exec(text, ...bind(args));
          const info = sql.exec('SELECT changes() AS changes, last_insert_rowid() AS id').toArray()[0] || {};
          return { changes: info.changes || 0, lastInsertRowid: info.id || 0 };
        },
      };
    },
    exec(text) {
      sql.exec(text);
    },
    pragma(text) {
      try {
        sql.exec(`PRAGMA ${text}`);
      } catch {
        // Some pragmas are fixed in Durable Object SQLite.
      }
    },
    transaction(fn) {
      return (...args) => storage.transactionSync(() => fn(...args));
    },
  };
  return db;
}
