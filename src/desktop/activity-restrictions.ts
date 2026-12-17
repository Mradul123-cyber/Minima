import { createRequire } from 'node:module';
import { win32 } from 'node:path';
import { getForegroundActivityTarget } from './pilot-activity-native';

export type RestrictionTarget = { handle: string; pid: number; exePath: string };
export type RestrictionResult = 'requested' | 'not-applicable' | 'unavailable';
type WindowHandle = bigint;
type AppWindowAdapter = {
  foreground: () => RestrictionTarget | null;
  isNormalWindow: (handle: WindowHandle, pid: number) => boolean;
  minimize: (handle: WindowHandle) => boolean;
};

const OS_OR_SECURITY_APP = new Set([
  'minima.exe', 'electron.exe', 'codex.exe', 'chatgpt.exe', 'explorer.exe', 'taskmgr.exe', 'regedit.exe',
  'consent.exe', 'credentialuibroker.exe', 'logonui.exe', 'winlogon.exe', 'dwm.exe', 'shellhost.exe',
  'shellexperiencehost.exe', 'startmenuexperiencehost.exe', 'searchhost.exe', 'searchapp.exe',
  'applicationframehost.exe', 'systemsettings.exe', 'securityhealthsystray.exe', 'smartscreen.exe',
  'mmc.exe', 'powershell.exe', 'pwsh.exe', 'cmd.exe', 'conhost.exe', 'windowsterminal.exe',
  'textinputhost.exe', 'sihost.exe', 'mstsc.exe', 'msra.exe', 'quickassist.exe',
]);
const DEVICE_OR_STREAM = /[:<>"|?*\u0000-\u001f]/u;

/** Only exact, ordinary absolute .exe paths may be authorized; never basename matches. */
export function normalizeRestrictableExe(value: string, systemRoot = process.env.SystemRoot ?? 'C:\\Windows'): string | undefined {
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/iu.test(value) || value.length > 1024
    || DEVICE_OR_STREAM.test(value.slice(2)) || value.split(/[\\/]/u).some((part) => /[. ]$/u.test(part))) return undefined;
  const normalized = win32.normalize(value).toLowerCase();
  if (!normalized.endsWith('.exe') || OS_OR_SECURITY_APP.has(win32.basename(normalized))) return undefined;
  const windows = win32.normalize(systemRoot).toLowerCase().replace(/[\\/]+$/u, '');
  if (normalized.startsWith(`${windows}\\`) || /^[a-z]:\\windows\\/u.test(normalized)
    || /\\(?:windowsapps|system32|syswow64|winsxs|recovery|system volume information)\\/u.test(normalized)) {
    return undefined;
  }
  return normalized;
}

function sameWindow(live: RestrictionTarget | null, target: RestrictionTarget, expected: string) {
  return !!live && live.handle === target.handle && live.pid === target.pid && normalizeRestrictableExe(live.exePath) === expected;
}

let windows: AppWindowAdapter | null | undefined;
function loadWindows(): AppWindowAdapter | null {
  if (windows !== undefined) return windows;
  if (process.platform !== 'win32') return (windows = null);
  try {
    const requireModule = createRequire(__filename);
    const ffi = requireModule('koffi') as typeof import('koffi');
    const system = process.env.SystemRoot ?? 'C:\\Windows';
    const user = ffi.load(win32.join(system, 'System32', 'user32.dll'));
    const getForeground = user.func('uintptr_t __stdcall GetForegroundWindow()') as () => bigint | number;
    const ownerPid = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hwnd, _Out_ uint32_t* pid)') as (handle: WindowHandle, pid: number[]) => number;
    const getAncestor = user.func('uintptr_t __stdcall GetAncestor(uintptr_t hwnd, uint32_t flags)') as (handle: WindowHandle, flags: number) => bigint | number;
    const getWindow = user.func('uintptr_t __stdcall GetWindow(uintptr_t hwnd, uint32_t op)') as (handle: WindowHandle, operation: number) => bigint | number;
    const getStyle = user.func('int32_t __stdcall GetWindowLongW(uintptr_t hwnd, int32_t index)') as (handle: WindowHandle, index: number) => number;
    const visible = user.func('int __stdcall IsWindowVisible(uintptr_t hwnd)') as (handle: WindowHandle) => number;
    const enabled = user.func('int __stdcall IsWindowEnabled(uintptr_t hwnd)') as (handle: WindowHandle) => number;
    const iconic = user.func('int __stdcall IsIconic(uintptr_t hwnd)') as (handle: WindowHandle) => number;
    const hung = user.func('int __stdcall IsHungAppWindow(uintptr_t hwnd)') as (handle: WindowHandle) => number;
    const show = user.func('int __stdcall ShowWindowAsync(uintptr_t hwnd, int32_t command)') as (handle: WindowHandle, command: number) => number;
    windows = {
      foreground: getForegroundActivityTarget,
      isNormalWindow(handle, pid) {
        const owningPid = [0];
        const style = getStyle(handle, -16);
        const extendedStyle = getStyle(handle, -20);
        return BigInt(getForeground()) === handle && ownerPid(handle, owningPid) !== 0 && owningPid[0] === pid
          && BigInt(getAncestor(handle, 2)) === handle && BigInt(getWindow(handle, 4)) === 0n
          && (style & 0x00c00000) === 0x00c00000 && (style & 0x00020000) !== 0
          && (style & 0x40000000) === 0 && (extendedStyle & 0x00000080) === 0
          && visible(handle) !== 0 && enabled(handle) !== 0 && iconic(handle) === 0 && hung(handle) === 0;
      },
      minimize: (handle) => show(handle, 6) !== 0,
    };
  } catch { windows = null; }
  return windows;
}

/** Authorization is an exact selected executable path and is rechecked immediately before
 * the only effect, an ordinary app minimization. No termination, input capture, OS lock or
 * blocking hook. The user can always restore the window using standard OS controls. */
export function restrictForegroundActivity(
  target: RestrictionTarget | null,
  authorizedExePath: string,
  isAuthorizedNow: () => boolean,
  injected?: AppWindowAdapter,
): RestrictionResult {
  try {
    const expected = normalizeRestrictableExe(authorizedExePath);
    if (!target || !expected || normalizeRestrictableExe(target.exePath) !== expected || !isAuthorizedNow()
      || !/^[1-9][0-9]{0,19}$/u.test(target.handle) || !Number.isSafeInteger(target.pid)
      || target.pid <= 4 || target.pid > 0xffffffff || target.pid === process.pid) return 'not-applicable';
    const handle = BigInt(target.handle);
    if (handle > 0xffffffffffffffffn) return 'not-applicable';
    const adapter = injected ?? loadWindows();
    if (!adapter) return 'unavailable';
    if (!sameWindow(adapter.foreground(), target, expected) || !adapter.isNormalWindow(handle, target.pid)
      || !isAuthorizedNow() || !sameWindow(adapter.foreground(), target, expected)) return 'not-applicable';
    return adapter.minimize(handle) ? 'requested' : 'unavailable';
  } catch { return 'unavailable'; }
}
