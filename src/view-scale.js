export function metric(metres){
  const rounded=Number(metres.toFixed(metres<1?3:1));
  return rounded>=1000 ? Number((rounded/1000).toFixed(rounded>=1e8?0:2))+" km" : rounded+" m";
}

// Invert vertical NDC scaling at the orbit target. Orthographic clip w is 1.
export function viewScale(distance,sectorSize,width,height,projectionY,orthographic){
  const step=2*(orthographic?1:distance)*sectorSize/(height*projectionY);
  const limit=step*120;
  const magnitude=10**Math.floor(Math.log10(limit));
  const length=(limit>=5*magnitude?5:limit>=2*magnitude?2:1)*magnitude;
  return {range:metric(distance*sectorSize),span:metric(width*step),bar:metric(length),pixels:length/step};
}
