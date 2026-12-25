// Builds the Pedway schematic from a data snapshot (docs/map-layers.md, "Pedway schematic"):
//   node scripts/pedway-schematic.mjs [--snapshot ID] [--out _build/pedway-schematic] [--gap 60]
// --out docs/x writes there instead; docs/pedway-schematic.svg is one such copy.
// Writes graph.json and schematic.svg, and prints layout metrics and sizes.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { SCHEMATIC_LAYERS } from '../src/data-layers.js';
import { buildSchematic, renderSchematicSvg } from '../src/schematic.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const option = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const outDir = path.resolve(root, option('--out', '_build/pedway-schematic'));
const gap = Number(option('--gap', '60'));
const merge = Number(option('--merge', '30'));

const current = JSON.parse(await fs.readFile(path.join(root, 'data/current.json'), 'utf8'));
const snapshotId = option('--snapshot', current.snapshot);
const snapshot = JSON.parse(await fs.readFile(path.join(root, 'data/snapshots', `${snapshotId}.json`), 'utf8'));
const layer = async key => snapshot.files[key] ? JSON.parse(await fs.readFile(path.join(root, 'data', snapshot.files[key].path), 'utf8')).features : [];
const layers = Object.fromEntries(await Promise.all(SCHEMATIC_LAYERS.map(async key => [key, await layer(key)])));

const schematic = buildSchematic({ ...layers, snapshotId, attribution: snapshot.attribution, gap, merge });
const svg = renderSchematicSvg(schematic);
const graphText = JSON.stringify(schematic.graph);

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'graph.json'), graphText);
await fs.writeFile(path.join(outDir, 'schematic.svg'), svg + '\n');

const { stats } = schematic;
const gz = s => zlib.gzipSync(s, { level: 9 }).length, kib = n => `${(n / 1024).toFixed(1)} KiB`;
const totalLabels = stats.stationLabelsPlaced + stats.placeLabelsPlaced;
console.log(`Snapshot ${snapshotId}, ${Math.round(stats.layoutMs)} ms in all.\n`);
console.log('| Step | Count |\n| --- | ---: |');
console.log(`| Pedway ways | ${stats.rawCounts.ways} |`);
console.log(`| Nodes, edges (vertices 5 m apart merged) | ${stats.rawCounts.nodes}, ${stats.rawCounts.edges} |`);
console.log(`| Separate pieces before and after joining gaps ≤ ${gap} m | ${stats.piecesBefore} → ${stats.piecesAfter} (${stats.gaps} gap edges) |`);
console.log(`| Stations on the Pedway placed | ${stats.stationsPlaced} of ${stats.stationsTotal} features |`);
console.log(`| Entrances within 20 m of the Pedway | ${stats.entrances} of ${stats.entrancesTotal} access points |`);
console.log(`| Short edges merged (< ${merge} m) | ${stats.merged} |`);
console.log(`| Labels placed without overlap: stations, buildings | ${stats.stationLabelsPlaced} of ${stats.stationLabelsTotal}, ${stats.placeLabelsPlaced} of ${stats.placeLabelsTotal} |`);
console.log(`| Labels clear of corridor lines | ${stats.labelsClearOfLines} of ${totalLabels} |`);
console.log(`| Diagram nodes, edges | ${stats.nodes}, ${stats.edges} |`);
console.log(`| Direct octilinear edges (rest routed with 45° elbow) | ${stats.directOctilinear} of ${stats.edges} |`);
console.log(`| Rendered segments strictly octilinear | ${stats.octilinearSegments} of ${stats.totalSegments} |`);
console.log(`| Edge crossings, real geometry → diagram | ${stats.crossingsGeo} → ${stats.crossingsLayout} |`);
console.log(`\n| File | Raw | gzip -9 |\n| --- | ---: | ---: |`);
console.log(`| graph.json | ${kib(graphText.length)} | ${kib(gz(graphText))} |`);
console.log(`| schematic.svg | ${kib(svg.length)} | ${kib(gz(svg))} |`);
