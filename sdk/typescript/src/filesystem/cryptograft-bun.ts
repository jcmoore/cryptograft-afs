import { Buffer } from 'buffer';
import { Database as BunDatabase, type SQLQueryBindings } from 'bun:sqlite';
import { CryptograftAFS } from './cryptograft-afs.js';

type BunStatement = {
  run: (...params: SQLQueryBindings[]) => unknown;
  get: (...params: SQLQueryBindings[]) => unknown;
  all: (...params: SQLQueryBindings[]) => unknown[];
};

type BunDatabaseLike = {
  exec: (sql: string) => unknown;
  query: (sql: string) => BunStatement;
  close: () => void;
};

let configuredCustomSQLite = false;

class BunDatabasePromiseAdapter {
  private readonly db: BunDatabaseLike;

  constructor(db: BunDatabaseLike) {
    this.db = db;
  }

  prepare(sql: string) {
    const stmt = this.db.query(sql);
    return {
      run: async (...params: SQLQueryBindings[]) => stmt.run(...params),
      get: async (...params: SQLQueryBindings[]) => stmt.get(...params),
      all: async (...params: SQLQueryBindings[]) => stmt.all(...params),
    };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  close(): void {
    this.db.close();
  }
}

export type CryptograftBunOptions = {
  path: string;
  sqliteLibraryPath?: string;
  bufferCtor?: BufferConstructor;
};

export async function createCryptograftAFSForBun(
  options: CryptograftBunOptions
): Promise<{ fs: CryptograftAFS; close: () => void }> {
  if (options.sqliteLibraryPath && !configuredCustomSQLite) {
    BunDatabase.setCustomSQLite(options.sqliteLibraryPath);
    configuredCustomSQLite = true;
  }

  const db = new BunDatabase(options.path);
  const adapter = new BunDatabasePromiseAdapter(db);
  const fs = await CryptograftAFS.fromDatabase(
    adapter as never,
    options.bufferCtor ?? Buffer
  );

  return {
    fs,
    close: () => adapter.close(),
  };
}
