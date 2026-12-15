import { createStarMadeEncodedSegmentGeometryBatches, starMadeSegmentBlockWorldPosition, starMadeBlockLodModelName } from 'starmade-3d';

/** Exact block shapes, orientation, activation textures and transparency, in metres at the saved origin. */
export function createNativeEntityGeometry(segments, definitions) {
  const blockDefinitions = new Map(definitions.map(block => [block.id, block]));
  const batches = [], details = [];
  function isBlockMeshed({segment,index,block,blockDefinition}){
    if(!blockDefinition)return true;
    const name=starMadeBlockLodModelName(blockDefinition,block.active??true);
    if(!name)return true;
    details.push([name,blockDefinition.blockStyle,block.orientation,...starMadeSegmentBlockWorldPosition(segment,index)]);
    return false;
  }
  let triangles = 0;
  for (const segment of segments) {
    const geometry = createStarMadeEncodedSegmentGeometryBatches({ segment, neighborSegments: segments, blockDefinitions, isBlockMeshed });
    for (const [pass, buffer] of [['opaque', geometry.opaque], ['blended', geometry.blended]]) {
      try {
        if (!buffer.index.count) continue;
        triangles += buffer.index.count / 3;
        batches.push({ pass, indices: Array.from(buffer.index.array), attributes: Object.fromEntries(Object.entries(buffer.attributes)
          .filter(([name]) => name !== 'starMadeVertex')
          .map(([name, attribute]) => [name, { itemSize: attribute.itemSize, integer: attribute.array instanceof Int32Array, values: Array.from(attribute.array) }])) });
      } finally { buffer.dispose(); }
    }
  }
  return { kind: 'native', unit: 'metre', triangleCount: triangles, batches, details };
}
