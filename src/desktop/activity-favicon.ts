import { activityPng, type ActivityPng } from '../core/activity-identity';

const signature=Buffer.from('89504e470d0a1a0a','hex');
// Check dimensions before invoking any image decoder. Only Chrome-resized PNGs
// are accepted; no URLs, SVG, animated images or arbitrary attachment data.
export function checkedActivityFavicon(value:unknown):{png:ActivityPng;bytes:Buffer}|undefined{
  const png=activityPng(value);
  if(!png)return;
  const encoded=png.slice('data:image/png;base64,'.length);
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||bytes.length<45||!bytes.subarray(0,8).equals(signature))return;
  if(bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR')return;
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(w<1||h<1||w>64||h>64)return;
  let hasPixels=false;
  for(let start=8;start+12<=bytes.length;){
    const length=bytes.readUInt32BE(start),end=start+length+12;
    if(end>bytes.length)return;
    const type=bytes.toString('ascii',start+4,start+8);
    if(type==='acTL'||type==='fdAT'||type==='fcTL')return;
    if(type==='IDAT')hasPixels=true;
    if(type==='IEND')return length===0&&hasPixels&&end===bytes.length?{png,bytes}:undefined;
    start=end;
  }
}