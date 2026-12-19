import { randomBytes,scryptSync,timingSafeEqual } from 'node:crypto';
import { STRICT_DISABLE_DELAY_MS } from '../core/pilot-activity';

export function validStrictPassword(value:unknown):value is string {
  return typeof value==='string'&&value.length>=8&&value.length<=128&&value.trim().length>0;
}

export function strictPasswordVerifier(password:string):string {
  if(!validStrictPassword(password))throw Error('Use 8 to 128 characters for the Strict block password.');
  const salt=randomBytes(16);
  return salt.toString('hex')+':'+scryptSync(password,salt,32).toString('hex');
}

export function strictPasswordMatches(password:unknown,verifier:string):boolean {
  if(!validStrictPassword(password)||!/^([a-f0-9]{32}):([a-f0-9]{64})$/u.test(verifier))return false;
  const salt=verifier.slice(0,32),key=verifier.slice(33);
  return timingSafeEqual(scryptSync(password,Buffer.from(salt,'hex'),32),Buffer.from(key,'hex'));
}

export function createStrictUnlock(elapsed=()=>performance.now(),wall=Date.now) {
  let readyAt:number|undefined, nextAttempt=0;
  return {
    start(){readyAt??=elapsed()+STRICT_DISABLE_DELAY_MS;},
    reset(){readyAt=undefined;nextAttempt=0;},
    wallDeadline(){return readyAt===undefined?undefined:wall()+Math.ceil(readyAt-elapsed());},
    canTry(){return readyAt!==undefined&&elapsed()>=readyAt&&elapsed()>=nextAttempt;},
    delayAttempt(){nextAttempt=elapsed()+1500;},
  };
}
