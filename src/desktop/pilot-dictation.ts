import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';

type DictationResult = { ok: true } | { ok: false; error: string };
type WindowsApi = {
  foreground: () => bigint | number;
  keyState: (key: number) => number;
  send: (count: number, events: Buffer, size: number) => number;
};

const INPUT_SIZE = 40; // Win64 INPUT; its union starts after 8 bytes.
const WIN = 0x5b;
const H = 0x48;
const focusError = 'Click the Minima prompt, then try voice typing again.';
const manual = 'Could not open voice typing automatically. Click the prompt and press Windows + H.';
let native: WindowsApi | undefined;

function windowsApi(): WindowsApi {
  if (native) return native;
  const ffi = createRequire(__filename)('koffi') as typeof import('koffi');
  const user32 = ffi.load(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'user32.dll'));
  native = {
    foreground: user32.func('uintptr_t __stdcall GetForegroundWindow()'),
    keyState: user32.func('int16_t __stdcall GetAsyncKeyState(int32_t key)'),
    send: user32.func('uint32_t __stdcall SendInput(uint32_t count, void *events, int32_t size)'),
  };
  return native;
}

function keyEvents(keys: ReadonlyArray<readonly [number, boolean]>): Buffer {
  const events = Buffer.alloc(keys.length * INPUT_SIZE);
  keys.forEach(([key, up], index) => {
    const i = index * INPUT_SIZE;
    events.writeUInt32LE(1, i); // INPUT_KEYBOARD
    events.writeUInt16LE(key, i + 8);
    events.writeUInt32LE((key === WIN ? 1 : 0) | (up ? 2 : 0), i + 12);
  });
  return events;
}

export function openNativeDictation(win: BrowserWindow): DictationResult {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Minima opens Windows voice typing on Windows only. Focus the prompt and use your system’s dictation shortcut.' };
  }
  if (process.arch !== 'x64' && process.arch !== 'arm64') return { ok: false, error: manual };
  if (win.isDestroyed() || !win.isVisible() || !win.isFocused()) return { ok: false, error: focusError };
  try {
    const hwnd = win.getNativeWindowHandle().readBigUInt64LE();
    const api = windowsApi();
    const focused = () => hwnd !== 0n && BigInt(api.foreground()) === hwnd;
    if (!focused()) return { ok: false, error: focusError };

    // Avoid mixing this shortcut with any physically held modifier or H.
    const interferingKeys = [0x10, 0x11, 0x12, WIN, 0x5c, H];
    if (interferingKeys.some(key => (api.keyState(key) & 0x8000) !== 0)) {
      return { ok: false, error: 'Release the keyboard keys, then try voice typing again.' };
    }
    const events = keyEvents([[WIN, false], [H, false], [H, true], [WIN, true]]);
    if (!focused()) return { ok: false, error: focusError };

    const sent = api.send(4, events, INPUT_SIZE);
    if (sent === 4) return { ok: true };
    if (sent > 0 && focused()) {
      const releases = sent === 2 ? [[H, true], [WIN, true]] as const : [[WIN, true]] as const;
      api.send(releases.length, keyEvents(releases), INPUT_SIZE);
    }
  } catch {
    // Unsupported OS feature/ABI or an unavailable native binding: keep the manual path.
  }
  return { ok: false, error: manual };
}
