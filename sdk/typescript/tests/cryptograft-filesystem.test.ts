import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Database } from '@tursodatabase/database';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CryptograftAFS } from '../src/filesystem/cryptograft-afs.js';

async function resolveIno(db: Database, path: string): Promise<number> {
  const parts = path.split('/').filter(Boolean);
  let current = 1;
  const stmt = db.prepare('SELECT ino FROM fs_dentry WHERE parent_ino = ? AND name = ?');
  for (const part of parts) {
    const row = await stmt.get(current, part) as { ino: number } | undefined;
    if (!row) {
      throw new Error(`Path not found: ${path}`);
    }
    current = row.ino;
  }
  return current;
}

async function tableExists(db: Database, table: string): Promise<boolean> {
  const stmt = db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = ?");
  const row = await stmt.get(table) as { one: number } | undefined;
  return row !== undefined;
}

async function tableRowCount(db: Database, table: string): Promise<number> {
  const stmt = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`);
  const row = await stmt.get() as { count: number };
  return row.count;
}

describe('CryptograftAFS', () => {
  let db: Database;
  let fs: CryptograftAFS;
  let tempDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'cryptograft-fs-test-'));
    dbPath = join(tempDir, 'test.db');
    db = new Database(dbPath);
    await db.connect();
    await db.exec("PRAGMA unstable_capture_data_changes_conn('full')");
    fs = await CryptograftAFS.fromDatabase(db);
  });

  afterEach(async () => {
    try {
      await db.close();
    } catch {
      // ignore
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates and drops per-inode chunk tables on lifecycle', async () => {
    await fs.writeFile('/a.txt', Buffer.alloc(10000, 7));
    const ino = await resolveIno(db, '/a.txt');
    const table = `fs_data_inode_${ino}`;
    expect(await tableExists(db, table)).toBe(true);
    expect(await tableRowCount(db, table)).toBe(2);

    await fs.unlink('/a.txt');
    expect(await tableExists(db, table)).toBe(false);
  });

  it('hardlinks share inode and backing chunk table', async () => {
    await fs.writeFile('/src.bin', Buffer.alloc(12000, 1));
    await fs.link('/src.bin', '/alias.bin');

    const srcIno = await resolveIno(db, '/src.bin');
    const aliasIno = await resolveIno(db, '/alias.bin');
    expect(aliasIno).toBe(srcIno);

    const table = `fs_data_inode_${srcIno}`;
    expect(await tableExists(db, table)).toBe(true);

    await fs.unlink('/src.bin');
    expect(await fs.readFile('/alias.bin')).toHaveLength(12000);
    expect(await tableExists(db, table)).toBe(true);

    await fs.unlink('/alias.bin');
    expect(await tableExists(db, table)).toBe(false);
  });

  it('copyFile duplicates chunk rows into destination inode table', async () => {
    await fs.writeFile('/src.bin', Buffer.alloc(20000, 3));
    await fs.copyFile('/src.bin', '/dst.bin');

    const srcIno = await resolveIno(db, '/src.bin');
    const dstIno = await resolveIno(db, '/dst.bin');
    expect(dstIno).not.toBe(srcIno);

    const srcTable = `fs_data_inode_${srcIno}`;
    const dstTable = `fs_data_inode_${dstIno}`;
    expect(await tableExists(db, srcTable)).toBe(true);
    expect(await tableExists(db, dstTable)).toBe(true);
    expect(await tableRowCount(db, dstTable)).toBe(await tableRowCount(db, srcTable));

    await fs.writeFile('/dst.bin', Buffer.alloc(100, 4));
    expect((await fs.readFile('/src.bin')).length).toBe(20000);
    expect((await fs.readFile('/dst.bin')).length).toBe(100);
  });

  it('supports per-inode chunk_size and header metadata', async () => {
    await fs.writeFile('/a.bin', Buffer.alloc(3000, 9));
    expect(await fs.getFileChunkSize('/a.bin')).toBe(8192);

    await fs.setFileChunkSize('/a.bin', 1024);
    await fs.setFileHeader('/a.bin', Buffer.from('header-data'));
    await fs.writeFile('/a.bin', Buffer.alloc(3000, 9));

    const ino = await resolveIno(db, '/a.bin');
    const table = `fs_data_inode_${ino}`;
    expect(await tableRowCount(db, table)).toBe(3);

    const inodeStmt = db.prepare('SELECT chunk_size, header FROM fs_inode WHERE ino = ?');
    const inode = await inodeStmt.get(ino) as { chunk_size: number; header: Buffer | null };
    expect(inode.chunk_size).toBe(1024);
    expect(inode.header?.equals(Buffer.from('header-data'))).toBe(true);

    const header = await fs.getFileHeader('/a.bin');
    expect(header?.equals(Buffer.from('header-data'))).toBe(true);
  });
});
