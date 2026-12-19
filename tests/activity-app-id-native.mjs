import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {win32} from 'node:path';
import {createInterface} from 'node:readline';
import {createRequire} from 'node:module';
import {resolveWindowsRegisteredIcon} from '../src/desktop/windows-registered-icon.ts';

if(process.platform!=='win32'){
  console.log('Skipped native Windows identity and icon test.');
  process.exit(0);
}
// The production Electron main bundle is CJS. Require the source through the
// tsx CJS entry to exercise the identical Koffi code without opening Minima.
const require=createRequire(import.meta.url);
require('tsx/cjs');
const {getWindowsActivityAppId}=require('../src/desktop/pilot-activity-native.ts');
const powershell=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const script=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Fixture {
  [StructLayout(LayoutKind.Sequential)] struct PropertyKey {
    public Guid Format;
    public uint Id;
  }
  [StructLayout(LayoutKind.Explicit, Size=24)] struct PropertyValue {
    [FieldOffset(0)] public ushort Vt;
    [FieldOffset(8)] public IntPtr Pointer;
  }
  [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface Store {
    [PreserveSig] int GetCount(out uint n);
    [PreserveSig] int GetAt(uint n,out PropertyKey key);
    [PreserveSig] int GetValue(ref PropertyKey key,out PropertyValue value);
    [PreserveSig] int SetValue(ref PropertyKey key,ref PropertyValue value);
    [PreserveSig] int Commit();
  }
  [DllImport("shell32.dll",ExactSpelling=true)] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd,ref Guid id,[MarshalAs(UnmanagedType.Interface)]out Store store);
  [DllImport("ole32.dll",ExactSpelling=true)] static extern int PropVariantClear(ref PropertyValue value);
  public static void SetAppId(IntPtr hwnd,string name) {
    Guid iid=typeof(Store).GUID;
    Store store;
    Marshal.ThrowExceptionForHR(SHGetPropertyStoreForWindow(hwnd,ref iid,out store));
    var key=new PropertyKey{Format=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),Id=5};
    var value=new PropertyValue{Vt=31,Pointer=Marshal.StringToCoTaskMemUni(name)};
    try {
      Marshal.ThrowExceptionForHR(store.SetValue(ref key,ref value));
    } finally { PropVariantClear(ref value); Marshal.ReleaseComObject(store); }
  }
}
'@
$alpha=[Windows.Forms.Form]::new()
$beta=[Windows.Forms.Form]::new()
$alpha.ShowInTaskbar=$false
$beta.ShowInTaskbar=$false
$alpha.Icon=[Drawing.SystemIcons]::Warning
$beta.Icon=[Drawing.SystemIcons]::Information
[Fixture]::SetAppId($alpha.Handle,'Minima.Test.WindowAlpha')
[Fixture]::SetAppId($beta.Handle,'Minima.Test.WindowBeta')
[Console]::Out.WriteLine("$PID $($alpha.Handle.ToInt64()) $($beta.Handle.ToInt64())")
[Windows.Forms.Application]::Run()
`;
const child=spawn(powershell,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
  windowsHide:true,stdio:['ignore','pipe','pipe'],
});
const output=createInterface({input:child.stdout});
let errors='';
child.stderr.on('data',chunk=>{errors+=chunk.toString();});
let timer;
try{
  const [line]=await Promise.race([
    once(output,'line'),
    once(child,'exit').then(()=>{throw Error('Hidden fixture ended: '+errors);}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Hidden fixture timed out: '+errors)),7000);}),
  ]);
  const [pid,first,second]=line.split(' ');
  const a={handle:first,pid:Number(pid),exePath:powershell};
  const b={...a,handle:second};
  assert.equal(getWindowsActivityAppId(a),'Minima.Test.WindowAlpha');
  assert.equal(getWindowsActivityAppId(b),'Minima.Test.WindowBeta');
  assert.equal(getWindowsActivityAppId({...a,pid:a.pid+1}),undefined);
  const [one,two,wrong]=await Promise.all([
    resolveWindowsRegisteredIcon({...a,appId:'Minima.Test.WindowAlpha'}),
    resolveWindowsRegisteredIcon({...b,appId:'Minima.Test.WindowBeta'}),
    resolveWindowsRegisteredIcon({...a,pid:a.pid+1}),
  ]);
  assert.ok(one&&two&&one!==two);
  assert.equal(wrong,undefined);
  console.log('Distinct native app IDs and window icons verified for two hidden windows of one process.');
} finally {
  clearTimeout(timer);
  output.close();
  child.kill();
}
