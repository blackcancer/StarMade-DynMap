import { segmentKey, createStarMadeEncodedSegmentGeometryBatches, starMadeSegmentBlockWorldPosition, starMadeBlockLodModelName } from 'starmade-3d';

// Copy typed buffers into the JSON wire format without growing an iterator-backed array.
function numbers(buffer,typed) {
  if(typed)return buffer;
  const values = new Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) values[i] = buffer[i];
  return values;
}

/** Exact block shapes, orientation, activation textures and transparency, in metres at the saved origin. */
export function createNativeEntityGeometry(segments, definitions, neighbors, typed=false) {
  const blockDefinitions = new Map(definitions.map(block => [block.id, block]));
  const neighborSegments = neighbors ?? new Map(segments.map(s => [segmentKey(s.x, s.y, s.z), s]));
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
    const geometry = createStarMadeEncodedSegmentGeometryBatches({ segment, neighborSegments, blockDefinitions, isBlockMeshed });
    for (const [pass, buffer] of [['opaque', geometry.opaque], ['blended', geometry.blended]]) {
      try {
        if (!buffer.index.count) continue;
        triangles += buffer.index.count / 3;
        batches.push({ pass, indices: numbers(buffer.index.array,typed), attributes: Object.fromEntries(Object.entries(buffer.attributes)
          .filter(([name]) => name !== 'starMadeVertex')
          .map(([name, attribute]) => [name, { itemSize: attribute.itemSize, integer: attribute.array instanceof Int32Array, values: numbers(attribute.array,typed) }])) });
      } finally { buffer.dispose(); }
    }
  }
  return { kind: 'native', unit: 'metre', triangleCount: triangles, batches, details };
}
