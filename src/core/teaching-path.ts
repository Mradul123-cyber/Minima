// Deliberately small SVG path grammar. Reject partial commands and huge relative
// excursions before the browser's path parser can silently truncate the drawing.
const arity:Record<string,number>={M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7,Z:0};
export function validTeachingPath(d:string) {
  if(d.length>550||!/^[Mm]/.test(d)||/,\s*(?:,|[a-z]|$)|[a-z]\s*,/i.test(d))return false;
  const token=/[MLHVCSQTAZ]|[+-]?(?:\d+\.?\d*|\.\d+)|[\s,]+/iy;
  let x=0,y=0,x0=0,y0=0,i=0,command='',draws=0;
  let values:number[]=[];
  let needsArgs=false;
  while(i<d.length){
    token.lastIndex=i;
    const match=token.exec(d);
    if(!match)return false;
    i=token.lastIndex;
    const value=match[0];
    if(/^[\s,]/.test(value))continue;
    if(/^[a-z]/i.test(value)){
      if(needsArgs||values.length)return false;
      command=value;
      if(value.toUpperCase()==='Z'){x=x0;y=y0;command='';}
      needsArgs=Boolean(command);
      continue;
    }
    if(!command||Math.abs(+value)>4096)return false;
    const kind=command.toUpperCase();
    if(kind==='A'&&(values.length===3||values.length===4)&&!/^([01])$/.test(value))return false;
    values.push(+value);
    if(values.length!==arity[kind])continue;
    if(kind==='A'&&(values[0]! < 0||values[1]! < 0))return false;
    const relative=kind!==command;
    if(kind!=='V')x=(relative?x:0)+(kind==='H'?values[0]!:values.at(-2)!);
    if(kind!=='H')y=(relative?y:0)+values.at(-1)!;
    if(Math.max(Math.abs(x),Math.abs(y))>4096)return false;
    if(kind==='M'){x0=x;y0=y;command=relative?'l':'L';}else draws++;
    values=[];
    needsArgs=false;
  }
  return !needsArgs&&!values.length&&draws>0;
}
