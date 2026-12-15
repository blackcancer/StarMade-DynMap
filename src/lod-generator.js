import {terrain} from './terrain.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createSmd3V2Styles, parseSmd3 } from 'starmade-decoder';
import { createNativeEntityGeometry } from './native-geometry.js';
import { createStarMadeBlueprintLod } from 'starmade-3d';

export const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');

/** Decode a stable source snapshot into three geometry levels without writing game files. */
export async function generateLodLevels(sources, load = readFile, definitions = [], recipe, runtime) {
  const v2Styles = createSmd3V2Styles(definitions);
  const segments = recipe ? terrain(recipe,runtime) : [];
  for (const source of sources) {
    const bytes = await load(source.path);
    const limit = source.large ? 16777216 : 8388608;
    if (bytes.length > limit || fingerprint(bytes) !== source.hash) throw new Error('LOD source changed or exceeds 8 MiB');
    const region = parseSmd3(bytes, { v2Styles, maxInputBytes: limit, maxBlocks: limit / 2 });
    segments.push(...region.segments);
  }
  const palette = new Map(definitions.filter(block => block.lodColor).map(block => [block.id, { color: block.lodColor }]));
  const levels = { 0: createNativeEntityGeometry(segments, definitions) };
  for (const cellSize of [1, 2, 4]) levels[cellSize] = createStarMadeBlueprintLod({ segments, cellSize, palette: type => palette.get(type) });
  for (const source of sources) {
    if (fingerprint(await load(source.path)) !== source.hash) throw new Error('LOD source changed during generation');
  }
  return levels;
}
