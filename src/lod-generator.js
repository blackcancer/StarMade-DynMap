import {blockParts} from './block-wire.js';
import {terrain} from './terrain.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Smd3OrientationContext, streamSmd3 } from 'starmade-decoder';
import { createNativeEntityGeometry } from './native-geometry.js';
import { createStarMadeBlueprintLod, validatePackedSegment, segmentFromStarMadeWords } from 'starmade-3d';

export const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');

/** Decode a stable source snapshot into three geometry levels without writing game files. */
export async function generateLodLevels(sources, load = readFile, definitions = [], recipe, runtime, requested=[4,2,1,0], cache) {
  const orientationContext = Smd3OrientationContext.fromCatalogue(definitions);
  // Keep the most recent decoded snapshot within a worker. Always verify the
  // source bytes, including when another entity uses the same blueprint.
  const key=JSON.stringify([recipe,sources.map(s=>s.hash)]);
  const retained=cache?.snapshot?.key===key;
  const segments=retained ? cache.snapshot.segments : recipe ? await terrain(recipe,runtime,cache) : [];
  for (const source of sources) {
    const bytes = await load(source.path);
    const limit = source.large ? 16777216 : 8388608;
    if (bytes.length > limit || fingerprint(bytes) !== source.hash) throw new Error('LOD source changed or exceeds 8 MiB');
    if(retained)continue;
    const options = { orientationContext, sideNormals: runtime?.sideNormals, maxInputBytes: limit, maxBlocks: limit / 2 };
    // Decode the verified bytes. Never publish partial geometry on a late stream error.
    for await (const event of streamSmd3(bytes, options)) {
      if (event.kind === 'segment') {
        // Preview cells only need the low 13 type bits. Preserve the full
        // canonical words for the SDK when native geometry is requested.
        let segment;
        if(cache?.typed){
          validatePackedSegment(event);
          segment=event;
        }else segment=segmentFromStarMadeWords(event);
        segment.digest=fingerprint(event.words);
        segments.push(segment);
      }
      else if (event.status !== 'complete') throw new Error(event.diagnostics[0].message);
    }
  }
  if(cache && !recipe && segments.length<=32)cache.snapshot={key,segments};
  const palette = new Map(definitions.filter(block => block.lodColor).map(block => [block.id, { color: block.lodColor }]));
  const levels = {};
  const material=type=>palette.get(type);
  for(const cellSize of requested){
    if(cellSize==='blocks')levels.blocks=blockParts(segments);
    else if(cache && (!recipe || cache.typed) && segments.length)levels[cellSize]=cache.build(segments,cellSize,definitions,material);
    else levels[cellSize]=cellSize
      ? createStarMadeBlueprintLod({segments,cellSize,palette:material})
      : createNativeEntityGeometry(segments,definitions);
  }
  for (const source of sources) {
    if (fingerprint(await load(source.path)) !== source.hash) throw new Error('LOD source changed during generation');
  }
  return levels;
}
