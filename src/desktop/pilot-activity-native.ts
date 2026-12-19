import { createRequire } from 'node:module';
import { join, win32 } from 'node:path';

export type NativeActivityEvent = { executable: string | null; idle: boolean; timestamp: number; window?:ForegroundActivityTarget };
export type NativeActivitySource = {
  currentExecutable(): string | null;
  currentWindow?(): ForegroundActivityTarget|null;
  idleMilliseconds(): number;
  listen(change: () => void): () => void;
};
export type ForegroundActivityTarget = { handle: string; pid: number; exePath: string };
type Options = {
  onActivity(event: NativeActivityEvent): void;
  onError?(reason: string): void;
  idleThresholdMs?: number;
  idlePollMs?: number;
  source?: NativeActivitySource;
  now?: () => number;
};

export function validWindowsActivityAppId(value:unknown):value is string{
  return typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._!+{}-]{0,179}$/.test(value);
}

export function executableBasename(path: string | null): string | null {
  if (!path || /[\x00-\x1f\x7f]/.test(path)) return null;
  const executable = win32.basename(path).toLowerCase();
  return executable.length <= 260 && /^[^\\/]+\.exe$/.test(executable) ? executable : null;
}

function bindWindowsSource() {
  if (process.platform !== 'win32') throw Error('Windows application monitoring is unavailable on this platform.');
  const requireModule = createRequire(__filename);
  const ffi = requireModule('koffi') as typeof import('koffi');
  const dir = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const user = ffi.load(join(dir, 'user32.dll'));
  const kernel = ffi.load(join(dir, 'kernel32.dll'));
  const callbackType = ffi.proto('void __stdcall MinimaWinEvent(uintptr_t hook, uint32_t event, uintptr_t window, int32_t objectId, int32_t childId, uint32_t threadId, uint32_t time)');
  const hookFunction = user.func('SetWinEventHook', 'uintptr_t', ['uint32_t', 'uint32_t', 'uintptr_t', ffi.pointer(callbackType), 'uint32_t', 'uint32_t', 'uint32_t']);
  const unhook = user.func('int32_t __stdcall UnhookWinEvent(uintptr_t hook)');
  const foreground = user.func('uintptr_t __stdcall GetForegroundWindow()');
  const pidForWindow = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t window, _Out_ uint32_t *pid)');
  const openProcess = kernel.func('uintptr_t __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)');
  const closeProcess = kernel.func('int32_t __stdcall CloseHandle(uintptr_t handle)');
  const processImage = kernel.func('int32_t __stdcall QueryFullProcessImageNameW(uintptr_t process, uint32_t flags, void *name, _Inout_ uint32_t *size)');
  const getLastInput = user.func('int32_t __stdcall GetLastInputInfo(void *lastInput)');
  const getTick = kernel.func('uint32_t __stdcall GetTickCount()');
  const shell=ffi.load(join(dir,'shell32.dll'));
  const ole=ffi.load(join(dir,'ole32.dll'));
  const shellProperties=shell.func('int32_t __stdcall SHGetPropertyStoreForWindow(uintptr_t hwnd, const void *iid, _Out_ void **store)');
  const initCom=ole.func('int32_t __stdcall CoInitializeEx(void *reserved,uint32_t mode)');
  const uninitCom=ole.func('void __stdcall CoUninitialize()');
  const clearVariant=ole.func('int32_t __stdcall PropVariantClear(void *value)');
  const getValue=ffi.proto('int32_t __stdcall MinimaGetWindowProperty(void *store,const void *key,void *value)');
  const release=ffi.proto('uint32_t __stdcall MinimaReleasePropertyStore(void *store)');
  const storeId=Buffer.from('eb8e6d88f28c46448d02cdba1dbdcf99','hex');
  const appIdKey=Buffer.from('55284c9f799f394ba8d0e1d42de1d5f305000000','hex');
  const packageAppId=kernel.func('int32_t __stdcall GetApplicationUserModelId(uintptr_t process, _Inout_ uint32_t *size, void *id)');
  const lastInput = Buffer.alloc(8);
  lastInput.writeUInt32LE(lastInput.length);

  function resolveWindow(hwnd: number | bigint): ForegroundActivityTarget | null {
    if (!hwnd) return null;
    const pid = [0];
    if (!pidForWindow(hwnd, pid) || !pid[0]) return null;
    const handle = openProcess(0x1000, 0, pid[0]); // PROCESS_QUERY_LIMITED_INFORMATION.
    if (!handle) return null;
    try {
      const size = [32768];
      const buffer = Buffer.alloc(size[0]! * 2);
      if (!processImage(handle, 0, buffer, size)) return null;
      const exePath = buffer.toString('utf16le', 0, size[0]! * 2);
      const confirmed = [0];
      if (!pidForWindow(hwnd, confirmed) || confirmed[0] !== pid[0]) return null;
      return { handle: String(hwnd), pid: pid[0], exePath };
    } finally { closeProcess(handle); }
  }
  return {
    currentExecutable(){
      const window=resolveWindow(foreground());
      return window?.pid===process.pid?'minima.exe':executableBasename(window?.exePath??null);
    },
    currentWindow(){ return resolveWindow(foreground()); },
    appId(target:ForegroundActivityTarget):string|undefined{
      if(!/^[1-9]\d{0,19}$/.test(target.handle)||target.pid===process.pid)return;
      const hwnd=BigInt(target.handle);
      const pid=[0];
      if(!pidForWindow(hwnd,pid)||pid[0]!==target.pid)return;
      const hr=initCom(null,2);
      try{
        if(hr>=0||hr===-2147417850){ // Already initialized with the other apartment model.
          const output=[null];
          if(shellProperties(hwnd,storeId,output)>=0&&output[0]){
            const propertyStore=output[0], table=ffi.decode(propertyStore,'void *');
            const value=Buffer.alloc(24);
            try{
              const len=ffi.sizeof('void *');
              const getter=ffi.decode(table,len*5,'void *');
              if(ffi.call(getter,getValue,propertyStore,appIdKey,value)>=0&&value.readUInt16LE(0)===31){
                const ptr=ffi.decode(value,8,'void *');
                if(ptr){
                  const id=ffi.decode.string16(ptr);
                  if(validWindowsActivityAppId(id))return id;
                }
              }
            }finally{
              clearVariant(value);
              ffi.call(ffi.decode(table,ffi.sizeof('void *')*2,'void *'),release,propertyStore);
            }
          }
        }
      }catch{/* An unavailable window property store does not prevent process fallback. */}
      finally{if(hr>=0)uninitCom();}
      const processHandle=openProcess(0x1000,0,target.pid);
      if(!processHandle)return;
      try{
        const size=[256],value=Buffer.alloc(512);
        if(packageAppId(processHandle,size,value)!==0)return;
        const length=size[0]??0;
        if(length<2||length>256)return;
        const id=value.toString('utf16le',0,(length-1)*2);
        return validWindowsActivityAppId(id)?id:undefined;
      }finally{closeProcess(processHandle);}
    },
    target(): ForegroundActivityTarget | null {
      const result = resolveWindow(foreground());
      return result && result.handle === String(foreground()) ? result : null;
    },
    revalidate(target: ForegroundActivityTarget, requireForeground: boolean): boolean {
      if (!/^[1-9]\d{0,19}$/.test(target.handle)) return false;
      const hwnd=BigInt(target.handle);
      if (hwnd>0xffffffffffffffffn || (requireForeground && target.handle!==String(foreground()))) return false;
      const current=resolveWindow(hwnd);
      return !!current && target.pid===current.pid && target.exePath.toLowerCase()===current.exePath.toLowerCase()
        && (!requireForeground || target.handle===String(foreground()));
    },
    idleMilliseconds() {
      // GETLASTINPUTINFO reveals a tick count only, never keys or input content.
      if (!getLastInput(lastInput)) throw Error('Windows could not read idle status.');
      return (getTick() - lastInput.readUInt32LE(4)) >>> 0;
    },
    listen(change: () => void) {
      // EVENT_SYSTEM_FOREGROUND, WINEVENT_OUTOFCONTEXT. Electron's main thread has a Windows message loop.
      const callback = ffi.register((_handle: bigint | number, event: number) => {
        // No inspection in the native callback; re-enter JavaScript on the Node event loop.
        if (event === 3) change();
      }, ffi.pointer(callbackType));
      let hook: number | bigint;
      try {
        hook = hookFunction(3, 3, 0, callback, 0, 0, 0);
        if (!hook) throw Error('Windows rejected the foreground event hook.');
      } catch (error) {
        ffi.unregister(callback);
        throw error;
      }
      return () => {
        // Do not release a trampoline that Windows is still using if unhook fails.
        if (!unhook(hook)) throw Error('Windows could not release the foreground event hook.');
        ffi.unregister(callback);
      };
    },
  };
}

// Only authorized local enforcement calls these helpers. Never publish targets to the renderer or store.
let sharedNative: ReturnType<typeof bindWindowsSource> | undefined;
function windowsSource() { return sharedNative ??= bindWindowsSource(); }
export function getForegroundActivityTarget(): ForegroundActivityTarget | null {
  try { return windowsSource().target(); } catch { return null; }
}
export function getWindowsActivityAppId(target:ForegroundActivityTarget):string|undefined{
  try{ return windowsSource().appId(target); }catch{return undefined;}
}
export function revalidateActivityTarget(target: ForegroundActivityTarget, requireForeground = true): boolean {
  try { return windowsSource().revalidate(target,requireForeground); } catch { return false; }
}

export function createNativeActivityMonitor(opts: Options) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let queued: ReturnType<typeof setImmediate> | undefined;
  let unlisten: (() => void) | undefined;
  let active = false;
  let generation = 0;
  let source: NativeActivitySource | undefined;
  let executable: string | null = null;
  let foregroundTarget:ForegroundActivityTarget|null|undefined;
  let previous:NativeActivityEvent|undefined;
  const threshold = opts.idleThresholdMs ?? 120_000;
  const poll = Math.max(10, opts.idlePollMs ?? 5000);
  const now = opts.now ?? Date.now;
  const report = (reason: string) => opts.onError?.(reason);

  function stop() {
    active = false;
    if (timer) clearInterval(timer);
    if (queued) clearImmediate(queued);
    const cleanup = unlisten;
    timer = undefined;
    queued = undefined;
    unlisten = undefined;
    source = undefined;
    previous = undefined;
    executable = null;
    foregroundTarget=undefined;
    try { cleanup?.(); } catch { report('Windows could not fully release application monitoring. No new activity will be read.'); }
  }

  function sample(foregroundChanged: boolean) {
    if (!active || !source) return;
    try {
      if(foregroundChanged){
        foregroundTarget=source.currentWindow?.();
        executable=foregroundTarget?.pid===process.pid?'minima.exe':
          executableBasename(source.currentWindow?foregroundTarget?.exePath??null:source.currentExecutable());
      }
      const idle = source.idleMilliseconds() >= threshold;
      const window=!idle&&foregroundTarget?foregroundTarget:undefined;
      if(previous?.executable===executable&&previous.idle===idle&&previous.window?.handle===window?.handle&&previous.window?.pid===window?.pid)return;
      previous={executable,idle,timestamp:now(),...(window&&{window})};
      opts.onActivity(previous);
    } catch {
      stop();
      report('Windows application monitoring stopped because status could not be read.');
    }
  }

  return {
    start() {
      if (active) return true;
      try {
        source = opts.source ?? windowsSource();
        active = true;
        const subscription = ++generation;
        unlisten = source.listen(() => {
          if (!active || subscription!==generation || queued) return;
          queued = setImmediate(() => {
            queued = undefined;
            sample(true);
          });
        });
        sample(true);
        if (!active) return false;
        timer = setInterval(() => sample(false), poll);
        timer.unref();
        return true;
      } catch (error) {
        stop();
        const unavailable = process.platform !== 'win32' && !opts.source;
        report(unavailable && error instanceof Error ? error.message : 'Windows application monitoring could not start.');
        return false;
      }
    },
    stop,
    running: () => active,
  };
}
