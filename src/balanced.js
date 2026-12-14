// Start at the Euclidean lower bound. Distribute the residual unit steps
// across the shortest jumps first, largest squared-cost increase first.
export function balancedLeg(start,end,range,max){
  if(!(range>=1&&Number.isFinite(range)))return null;
  const axes=['x','y','z'];
  const delta=axes.map(k=>end[k]-start[k]);
  const distance=Math.hypot(...delta);
  if(!distance)return [];
  for(let n=Math.ceil(distance/range);n<=max;n++){
    const base=delta.map(v=>Math.floor(Math.abs(v)/n));
    const steps=Array.from({length:n},()=>base.slice());
    for(const axis of [0,1,2].sort((a,b)=>base[b]-base[a])){
      const extra=Math.abs(delta[axis])%n;
      const lightest=steps.slice().sort((a,b)=>Math.hypot(...a)-Math.hypot(...b));
      for(let i=0;i<extra;i++)lightest[i][axis]++;
    }
    if(steps.some(s=>Math.hypot(...s)>range))continue;
    const pos=axes.map(k=>start[k]);
    return steps.map(step=>Object.fromEntries(axes.map((k,i)=>[k,pos[i]+=Math.sign(delta[i])*step[i]])));
  }
  return null;
}
