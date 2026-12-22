/** Original pen lines. A repeatable profile keeps the landscape still while typing. */
import {memo} from 'react'
function ridge(y:number, rise:number, phase:number, tilt:number){
  const path=[]
  for(let x=0;x<=440;x++){
    const a=(x+phase)
    const height= y + rise*(Math.sin(a/61)+.31*Math.sin(a/21)+.14*Math.cos(a/8)+.05*Math.sin(a/2.1)+.03*Math.cos(a*2.8))+tilt*(x-220)/220
    path.push(x+','+height.toFixed(1))
  }
  return 'M'+path.join(' L')+' V168H0Z'
}
const layers=[ridge(82,15,41,6),ridge(102,18,109,-8),ridge(136,15,34,19),ridge(142,21,215,-40)]
export const Landscape=memo(function Landscape(){
  return <svg className="fy-landscape" aria-hidden="true" viewBox="0 0 440 168">
    <circle cx="302" cy="53" r="21" fill="#ce6645" opacity=".86"/>
    {layers.map((d,i)=><g key={i}><path d={d} fill="var(--fy-ground)"/><path d={d} opacity={[.13,.23,.38,.64][i]} fill="currentColor"/></g>)}
    <g stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round"><path d="M116 48q6-1 10 4 2-6 9-8M138 34q4 0 6 3 2-4 6-5M154 47q4 0 6 3 1-3 5-5"/></g>
    <path d="M0 144Q150 125 292 158L390 168H0Z" fill="var(--fy-ground)" opacity=".76"/>
    <path fill="currentColor" d="M162 147q14 3 30-1l-5 5h-20zM177 144v-17l-9 17zM179 143v-11l5 11z"/>
    <path d="M118 154h51m10 0h32m-66 5h45m5-14h26m-35 17h21" stroke="currentColor" opacity=".4"/>
  </svg>
})
