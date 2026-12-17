// Fixed-width segment origins and canonical visual fields only. The server
// never sends SMD3 files, source names, timestamps or the six extra bits.
export function blockParts(segments){
  const parts=[new Uint32Array([segments.length])];
  for(const {x,y,z,words} of segments){
    parts.push(new Int32Array([x,y,z]),words.map(word=>word&0x03ffffff));
  }
  return parts.map(a=>new Uint8Array(a.buffer));
}

export function readBlocks(buffer){
  const words=new Uint32Array(buffer);
  if(words.length!==1+words[0]*32771)throw Error('Invalid segment payload');
  const segments=[];
  for(let i=1;i<words.length;i+=32771){
    const x=words[i]|0,y=words[i+1]|0,z=words[i+2]|0;
    segments.push({x,y,z,words:words.subarray(i+3,i+32771)});
  }
  return segments;
}
