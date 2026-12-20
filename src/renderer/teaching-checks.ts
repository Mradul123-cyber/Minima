import type {DynamicTeaching} from '../core/dynamic-teaching';
import {timingWarnings} from '../core/teaching-stage';

const overlap=(a:DOMRect,b:DOMRect)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
function visible(el:Element){
  for(let node:Element|null=el;node&&node.tagName!=='svg';node=node.parentElement)
    if(node instanceof SVGElement&&node.style.opacity==='0')return false;
  return true;
}

// Run at mount / font or size changes only. Use the browser's actual glyph,
// curve and group bounds, including rotation. One envelope for the entire
// performance prevents camera jumps when an object enters or moves.
export function checkFigure(svg:SVGSVGElement,plan:DynamicTeaching,render:(time:number)=>void,end:number){
  if(!svg.clientWidth)return;
  const issues=new Set(timingWarnings(plan.actions??[]));
  const labels=[...svg.querySelectorAll<SVGGraphicsElement>('[data-label],[data-fixed-label]')];
  const times=new Set([0,end]);
  const ids=new Set([...svg.querySelectorAll<SVGGElement>('[data-layer]')].map(e=>e.dataset.layer));
  for(const a of plan.actions??[]){
    if(!ids.has(a.id)||a.c>=end)continue;
    const t=a.c+a.at/1000,b=a.c+(a.to??Math.min(a.at+60,1000))/1000;
    times.add(t);times.add(b);
    if(a.k==='transform'||a.k==='move')times.add((t+b)/2);
  }
  let left=0,top=0,right=480,bottom=300;
  for(const t of times){
    render(t);
    const box=svg.getBBox();
    if(!Number.isFinite(box.width+box.height)||!box.width||!box.height)issues.add('invalid-geometry');
    left=Math.min(left,box.x-5);top=Math.min(top,box.y-5);
    right=Math.max(right,box.x+box.width+5);bottom=Math.max(bottom,box.y+box.height+5);
    const active=labels.filter(visible).map(e=>e.getBoundingClientRect());
    if(active.some((a,i)=>active.slice(i+1).some(b=>overlap(a,b))))issues.add('label-overlap');
  }
  if(left<0||top<0||right>480||bottom>300)issues.add('fitted-overflow');
  const bounds=[left,top,right-left,bottom-top].join(' ');
  if(bounds!==svg.getAttribute('viewBox'))svg.setAttribute('viewBox',bounds);
  for(const el of labels){
    if(el.getBoundingClientRect().height<12)issues.add('small-label');
  }
  for(const el of svg.querySelectorAll<SVGGeometryElement>('[data-stroke]')){
    if(!el.getTotalLength())issues.add('invalid-geometry');
  }
  svg.dataset.checks=[...issues].join(' ');
}

export function checkLayout(root:HTMLElement){
  const issues=new Set<string>();
  if(root.scrollWidth>root.clientWidth+2)issues.add('horizontal-overflow');
  if(root.scrollHeight>root.clientHeight+2)issues.add('vertical-overflow');
  for(const el of root.querySelectorAll<HTMLElement>('.mp-equation, .mp-copy, .mp-lesson')){
    if(el.scrollWidth>el.clientWidth+2)issues.add('clipping');
  }
  for(const el of root.querySelectorAll<HTMLElement>('.mp-lesson')){
    const text=el.querySelector('.mp-copy'),fig=el.querySelector('.mp-science');
    if(text&&fig&&overlap(text.getBoundingClientRect(),fig.getBoundingClientRect()))issues.add('overlap');
  }
  root.dataset.checks=[...issues].join(' ');
}
