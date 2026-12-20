import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { open, realpath, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative } from 'node:path';
import { app, dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { backupPassphraseSchema, backupPayloadSchema, restoreRequestSchema } from '../core/studio-backup';
import type { BackupPayload, RestoreResult } from '../core/studio-backup';

const requestSchema=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('memories')}),
  z.strictObject({kind:z.literal('backup'),passphrase:backupPassphraseSchema}),
]);
const label='Minima desktop backup v1';
const kdf={N:131072,r:8,p:1,maxmem:256*1024*1024};
const backupMaxBytes=48*1024*1024;
const encryptedSchema=z.strictObject({
  format:z.literal('minima-encrypted-backup'),version:z.literal(1),kdf:z.literal('scrypt'),cipher:z.literal('aes-256-gcm'),
  salt:z.base64().length(24),iv:z.base64().length(16),tag:z.base64().length(24),data:z.base64().min(4).max(backupMaxBytes),
});
function derive(passphrase:string,salt:Buffer) {
  return new Promise<Buffer>((resolve,reject)=>{
    scrypt(passphrase,salt,32,kdf,(error,derived)=>{if(error)reject(error);else resolve(derived);});
  });
}
async function decryptBackup(path:string,passphrase:string) {
  const file=await open(path,'r');
  let body:Buffer;
  try {
    const stat=await file.stat();
    if(!stat.isFile()||stat.size<1||stat.size>backupMaxBytes)throw new Error('Backup must be a Minima file under 48 MiB.');
    body=Buffer.alloc(stat.size);
    for(let at=0;at<body.length;){
      const {bytesRead}=await file.read(body,at,body.length-at,at);
      if(!bytesRead)throw new Error('Backup changed while it was being read.');
      at+=bytesRead;
    }
  } finally {await file.close();}
  let envelope:z.infer<typeof encryptedSchema>;
  try {envelope=encryptedSchema.parse(JSON.parse(body.toString('utf8')));}
  catch {throw new Error('This file is not a supported encrypted Minima backup.');}
  const key=await derive(passphrase,Buffer.from(envelope.salt,'base64'));
  let plaintext:Buffer;
  try {
    const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.iv,'base64'));
    decipher.setAAD(Buffer.from(label,'utf8'));
    decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
    plaintext=Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]);
  } catch {throw new Error('Incorrect passphrase or damaged backup.');}
  finally {key.fill(0);}
  try {
    const result=backupPayloadSchema.parse(JSON.parse(plaintext.toString('utf8')));
    if(Buffer.byteLength(JSON.stringify(result.data.history))>8*1024*1024)throw new Error('History too large.');
    return result;
  } catch {throw new Error('The backup contains unsupported Minima data.');}
  finally {plaintext.fill(0);}
}

export async function encryptBackup(payload:unknown,passphrase:string) {
  const salt=randomBytes(16),iv=randomBytes(12);
  const key=await derive(passphrase,salt);
  try {
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(label,'utf8'));
    const ciphertext=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]);
    return {format:'minima-encrypted-backup',version:1,kdf:'scrypt',cipher:'aes-256-gcm',
      salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:ciphertext.toString('base64')};
  } finally {key.fill(0);}
}

export function installStudioExport(config:{
  authorize:(event:IpcMainInvokeEvent)=>void;window:()=>BrowserWindow|undefined;owner:()=>string;
  memories:(owner:string)=>unknown;backup:(owner:string)=>unknown;
  restore:(owner:string,data:BackupPayload)=>void;
}) {
  let saving=false;
  ipcMain.handle('ask-dot:studio-export',async(event,input:unknown)=>{
    config.authorize(event);
    const request=requestSchema.parse(input);
    const win=config.window();
    if(!win||saving)throw new Error('An export is already in progress.');
    saving=true;
    try {
      const owner=config.owner();
      const backup=request.kind==='backup';
      const extension=backup?'minima':'json';
      const date=new Date().toISOString().slice(0,10);
      const options={title:backup?'Save full Minima backup':'Save Minima memories',
        defaultPath:'Minima-'+(backup?'backup-':'memories-')+date+'.'+extension,
        filters:[{name:backup?'Minima backup':'JSON file',extensions:[extension]}]};
      const result=await dialog.showSaveDialog(win,options);
      if(result.canceled||!result.filePath)return {saved:false};
      if(win.isDestroyed()||owner!==config.owner())throw new Error('Profile changed before export.');
      const path=result.filePath;
      if(!isAbsolute(path)||extname(path).toLowerCase()!=='.'+extension)throw new Error('Invalid export file type.');
      const directory=await realpath(dirname(path));
      const profile=await realpath(app.getPath('userData'));
      const rel=relative(profile,directory);
      if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..\\')&&!rel.startsWith('../')))throw new Error('Choose a location outside the Minima data folder.');
      if(win.isDestroyed()||owner!==config.owner())throw new Error('Profile changed before export.');
      const memory=config.memories(owner);
      const stamp=new Date().toISOString();
      const content=request.kind==='backup'
        ? await encryptBackup({format:'minima-backup',version:1,exportedAt:stamp,data:config.backup(owner),memories:memory},request.passphrase)
        : {format:'minima-memories',version:1,exportedAt:stamp,memories:memory};
      if(win.isDestroyed()||owner!==config.owner())throw new Error('Profile changed before export.');
      const bytes=JSON.stringify(content,null,backup?0:2)+'\n';
      if(backup&&Buffer.byteLength(bytes)>backupMaxBytes)throw new Error('Backup is larger than 48 MiB.');
      await writeFile(path,bytes,{encoding:'utf8',flag:'wx',mode:0o600});
      return {saved:true};
    } finally {saving=false;}
  });
  let staged:{owner:string;sender:number;frame:string;id:string;payload:BackupPayload}|undefined;
  let expiry:ReturnType<typeof setTimeout>|undefined;
  let loading=false;
  function discard() {staged=undefined;if(expiry)clearTimeout(expiry);expiry=undefined;}
  ipcMain.handle('ask-dot:studio-restore',async(event,input:unknown):Promise<RestoreResult>=>{
    config.authorize(event);
    const request=restoreRequestSchema.parse(input);
    const win=config.window();
    const owner=config.owner();
    const frame=event.senderFrame?.frameToken;
    const sender=event.sender.id;
    if(!win||!frame||saving||loading)throw new Error('Minima is busy. Try again.');
    if(request.action==='preview'){
      discard();
      loading=true;
      try {
        const result=await dialog.showOpenDialog(win,{title:'Open Minima backup',properties:['openFile'],filters:[{name:'Minima backup',extensions:['minima']}]});
        const path=result.filePaths[0];
        if(result.canceled||!path)return {status:'cancelled'};
        if(!isAbsolute(path)||extname(path).toLowerCase()!=='.minima')throw new Error('Choose an encrypted .minima backup.');
        const payload=await decryptBackup(path,request.passphrase);
        config.authorize(event);
        if(owner!==config.owner())throw new Error('Minima profile changed before restore.');
        const id=randomUUID();
        staged={owner,sender,frame,id,payload};
        expiry=setTimeout(discard,180_000);
        expiry.unref();
        return {status:'preview',id,exportedAt:payload.exportedAt,chats:payload.data.history.chats.length,
          folders:payload.data.history.folders.length,memories:payload.memories.entries.length};
      } finally {loading=false;}
    }
    if(!staged||staged.id!==request.id||staged.owner!==owner||staged.sender!==sender||staged.frame!==frame){
      if(request.action==='cancel')return {status:'cancelled'};
      throw new Error('Restore preview expired. Open the backup again.');
    }
    const {payload}=staged;
    discard();
    if(request.action==='cancel')return {status:'cancelled'};
    config.restore(owner,payload);
    return {status:'restored'};
  });
}
