// Packs release archives for a data snapshot (docs/data-history.md, H3):
//   data-<id>.tar.gz   current.json, snapshots/<id>.json, and its store/ files
//   raw-<id>.tar.gz    the raw Overpass replies named by manifest.raw (verified by SHA-256)
//
//   node scripts/pack-release.mjs <id> --out <dir> [--raw <raw-dir>] [--data-dir <dir>]
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { sha256Hex } from '../src/data-snapshot.js';
import { DATA_DIR, currentId, readManifest, readSnapshot, materialize } from './snapshots.mjs';

const RAW_FILE = /^[a-z][a-z0-9-]{0,31}\.json$/;
const tarEnv = { ...process.env, COPYFILE_DISABLE: '1' };

function createTarGz(srcDir, entries, outFile) {
  execFileSync('tar', ['-czf', path.resolve(outFile), '-C', srcDir, ...entries], { env: tarEnv, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Packs one snapshot (manifest, store files, current.json) into data-<id>.tar.gz. */
export async function packDataArchive(dataDir, id, outFile) {
  const { manifest, texts } = await readSnapshot(dataDir, id);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-pack-data-'));
  try {
    await materialize(tmp, manifest, texts);
    await fs.mkdir(path.dirname(path.resolve(outFile)), { recursive: true });
    createTarGz(tmp, ['current.json', 'snapshots', 'store'], outFile);
    return { archive: path.resolve(outFile), id, files: Object.keys(manifest.files) };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Packs the raw Overpass replies listed in manifest.raw into raw-<id>.tar.gz, verifying each SHA-256. */
export async function packRawArchive(dataDir, id, rawDir, outFile) {
  const manifest = await readManifest(dataDir, id);
  const raw = manifest.raw;
  if (!raw || !Object.keys(raw).length) throw new Error(`Snapshot ${id} has no raw input hashes in its manifest.`);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-pack-raw-'));
  try {
    const names = Object.keys(raw).sort();
    for (const name of names) {
      const file = `${name}.json`;
      let bytes;
      try { bytes = await fs.readFile(path.join(rawDir, file)); } catch (error) {
        throw new Error(error.code === 'ENOENT' ? `Raw file ${file} is missing from ${rawDir}.` : error.message);
      }
      if (bytes.length !== raw[name].bytes || await sha256Hex(bytes) !== raw[name].sha256) {
        throw new Error(`Raw file ${file} does not match snapshot ${id}’s manifest hash.`);
      }
      await fs.writeFile(path.join(tmp, file), bytes);
    }
    await fs.mkdir(path.dirname(path.resolve(outFile)), { recursive: true });
    createTarGz(tmp, names.map(name => `${name}.json`), outFile);
    return { archive: path.resolve(outFile), id, raw: names };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Safely extracts raw-<id>.tar.gz into destDir, rejecting unexpected paths. */
export async function unpackRawArchive(archivePath, destDir) {
  const listed = execFileSync('tar', ['-tzf', path.resolve(archivePath)], { encoding: 'utf8' })
    .split(/\r?\n/).map(line => line.replace(/^\.\//, '').trim()).filter(Boolean);
  if (!listed.length) throw new Error(`Archive ${archivePath} is empty.`);
  for (const entry of listed) {
    if (entry.startsWith('/') || entry.includes('..') || !RAW_FILE.test(entry)) {
      throw new Error(`Refusing unexpected archive entry “${entry}” in ${archivePath}.`);
    }
  }
  await fs.mkdir(destDir, { recursive: true });
  execFileSync('tar', ['-xzf', path.resolve(archivePath), '-C', destDir], { stdio: ['ignore', 'pipe', 'pipe'] });
  return listed.map(file => file.slice(0, -5)).sort();
}

async function main() {
  const args = process.argv.slice(2);
  const opt = name => {
    const i = args.indexOf(name);
    if (i < 0) return null;
    const value = args[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`${name} needs a value.`);
    args.splice(i, 2);
    return value;
  };
  const outDir = opt('--out');
  const rawDir = opt('--raw');
  const dataDirArg = opt('--data-dir');
  const dataDir = dataDirArg ? path.resolve(dataDirArg) : DATA_DIR;
  if (!outDir) throw new Error('Usage: node scripts/pack-release.mjs [<id>] --out <dir> [--raw <raw-dir>] [--data-dir <dir>]');
  const id = args[0] ?? await currentId(dataDir);
  const dataArchive = await packDataArchive(dataDir, id, path.join(outDir, `data-${id}.tar.gz`));
  console.log(`Packed ${dataArchive.archive} (${dataArchive.files.length} layers)`);
  if (rawDir) {
    const rawArchive = await packRawArchive(dataDir, id, rawDir, path.join(outDir, `raw-${id}.tar.gz`));
    console.log(`Packed ${rawArchive.archive} (${rawArchive.raw.length} raw replies)`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => { console.error(error.message); process.exit(1); });
}
