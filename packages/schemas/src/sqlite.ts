import { DatabaseSync } from "node:sqlite";
import type { StatementSync } from "node:sqlite";
import { migrate } from "./sync.js";
import type { Db, DbValue } from "./sync.js";

export type SqliteDb = Db & { close(): void };

/** Open a SQLite file through the Db port and create its local tables. */
export function openSqlite(
  file: string,
  options: { sync?: "NORMAL" | "FULL" } = {},
): SqliteDb {
  const database = new DatabaseSync(file);
  const sync = options.sync ?? "NORMAL";
  database.exec(
    `PRAGMA journal_mode=WAL; PRAGMA synchronous=${sync}; PRAGMA busy_timeout=5000;`,
  );
  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = database.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const port: SqliteDb = {
    run(sql, ...params) {
      prepare(sql).run(...params);
    },
    get<T>(sql: string, ...params: DbValue[]): T | undefined {
      return prepare(sql).get(...params) as T | undefined;
    },
    all<T>(sql: string, ...params: DbValue[]): T[] {
      return prepare(sql).all(...params) as T[];
    },
    transaction<T>(fn: () => T): T {
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      statements.clear();
      database.close();
    },
  };
  migrate(port);
  return port;
}
