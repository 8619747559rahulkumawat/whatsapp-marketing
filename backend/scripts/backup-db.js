#!/usr/bin/env node
/**
 * RSendix.pro — MongoDB backup script.
 *
 * Exports every collection to JSON files:
 *   <BACKUP_DIR or ./backups>/<YYYY-MM-DD_HHmmss>/<collection>.json
 *
 * Usage:
 *   node scripts/backup-db.js             Full backup (needs MONGODB_URI)
 *   node scripts/backup-db.js --dry-run   List collections + doc counts, write nothing
 *
 * MONGODB_URI is read from the environment, falling back to backend/.env.
 * Exit codes: 0 = success, 1 = configuration/connection error.
 * Restore: import the JSON files back with mongorestore-style tooling or a
 * small script using collection.insertMany(JSON.parse(...)) per file.
 */
const fs = require('fs');
const path = require('path');

try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
} catch { /* dotenv optional when env is set directly */ }

const mongoose = require('mongoose');

const DRY_RUN = process.argv.includes('--dry-run');
const uri = process.env.MONGODB_URI;

async function main() {
  if (!uri) {
    console.error('[Backup] ERROR: MONGODB_URI is not set (environment or backend/.env). Aborting — nothing was written.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const collections = await db.listCollections().toArray();
  const names = collections.map((c) => c.name).sort();

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-').replace(' ', '_');
  const backupRoot = path.resolve(__dirname, '..', process.env.BACKUP_DIR || 'backups');
  const outDir = path.join(backupRoot, stamp);
  if (!DRY_RUN) fs.mkdirSync(outDir, { recursive: true });

  let totalDocs = 0;
  const summary = [];
  for (const name of names) {
    const docs = await db.collection(name).find({}).toArray();
    totalDocs += docs.length;
    summary.push({ collection: name, documents: docs.length });
    if (!DRY_RUN) {
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(docs));
    }
  }

  console.log(`[Backup] Database: ${db.databaseName}`);
  console.log(`[Backup] Collections: ${names.length}, documents: ${totalDocs}`);
  for (const s of summary) console.log(`  - ${s.collection}: ${s.documents}`);
  if (DRY_RUN) {
    console.log('[Backup] Dry run — nothing written.');
  } else {
    console.log(`[Backup] Written to ${outDir}`);
    fs.writeFileSync(path.join(outDir, '_summary.json'), JSON.stringify({ at: new Date().toISOString(), database: db.databaseName, summary }, null, 2));
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error('[Backup] FAILED:', err.message);
  try { await mongoose.disconnect(); } catch { /* ignore */ }
  process.exit(1);
});
