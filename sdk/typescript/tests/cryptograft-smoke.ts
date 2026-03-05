import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database as BunDatabase } from 'bun:sqlite';
import { createCryptograftAFSForBun } from '../src/filesystem/cryptograft-bun.js';

const sqlite3mc = process.env.SQLITE3MC_DYLIB;
if (!sqlite3mc) {
  throw new Error('Set SQLITE3MC_DYLIB to the custom sqlite3mc dylib path');
}
const graftExt = process.env.GRAFT_EXT_DYLIB;
const tempDir = mkdtempSync(join(tmpdir(), 'cryptograft-bun-smoke-'));
const dbPath = join(tempDir, 'cryptograft.db');

BunDatabase.setCustomSQLite(sqlite3mc);
if (graftExt) {
  const graftDataDir = join(tempDir, 'graft-data');
  const graftConfigPath = join(tempDir, 'graft.toml');
  mkdirSync(graftDataDir, { recursive: true });
  writeFileSync(graftConfigPath, `data_dir = "${graftDataDir}"\n\n[remote]\ntype = "memory"\n`);
  process.env.GRAFT_CONFIG = graftConfigPath;
  const extDb = new BunDatabase(':memory:');
  extDb.loadExtension(graftExt);
  extDb.close();
}

const first = await createCryptograftAFSForBun({
  path: dbPath,
});

await first.fs.writeFile('/hello.txt', Buffer.from('hello cryptograft'));
const firstRead = await first.fs.readFile('/hello.txt', 'utf8');
if (firstRead !== 'hello cryptograft') {
  throw new Error(`unexpected first read: ${firstRead}`);
}

first.close();

const second = await createCryptograftAFSForBun({
  path: dbPath,
});
const secondRead = await second.fs.readFile('/hello.txt', 'utf8');
if (secondRead !== 'hello cryptograft') {
  throw new Error(`unexpected second read: ${secondRead}`);
}
second.close();

rmSync(tempDir, { recursive: true, force: true });
console.log('cryptograft bun smoke: ok');
