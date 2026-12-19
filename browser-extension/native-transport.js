// The worker is the only context that owns a native port.
const minimaNative = (() => {
  const browser = navigator.userAgent.includes('Edg/') ? 'edge' : 'chrome';
  let port, id = 0, retryAt = 0, retryDelay = 1000;
  const pending = new Map();
  function lost(peer) {
    if (port !== peer) return;
    port = undefined;
    retryAt = Date.now() + retryDelay;
    retryDelay = Math.min(15_000, retryDelay * 2);
    for (const [key, task] of pending) {
      pending.delete(key);
      clearTimeout(task.timeout);
      task.resolve({status:503});
    }
  }
  function connect() {
    if (port) return port;
    if (Date.now() < retryAt) return;
    let peer;
    try {
      peer = chrome.runtime.connectNative('com.minima.focus');
      port = peer;
      peer.onMessage.addListener(message => {
        if (port !== peer || !Number.isSafeInteger(message?.id) || !Number.isInteger(message?.status)
          || message.status < 100 || message.status > 599) return;
        const task = pending.get(message.id);
        if (!task) return;
        pending.delete(message.id);
        clearTimeout(task.timeout);
        retryDelay = 1000;
        task.resolve({status:message.status, body:message.body});
      });
      peer.onDisconnect.addListener(() => {
        // Reading lastError here prevents Chrome's unhandled disconnect warning.
        void chrome.runtime.lastError;
        lost(peer);
      });
      return peer;
    } catch {
      if (peer) lost(peer);
      else {
        retryAt = Date.now() + retryDelay;
        retryDelay = Math.min(15_000, retryDelay * 2);
      }
    }
  }
  function request(path, report = {}, session) {
    const peer = session ?? connect();
    if (!peer || port !== peer || pending.size >= 16) return Promise.resolve({status:503});
    const key = ++id;
    return new Promise(resolve => {
      const timeout = setTimeout(() => {
        pending.delete(key);
        resolve({status:503});
        // Drop stale replies and reconnect on the next heartbeat.
        lost(peer);
        try { peer.disconnect(); } catch { /* Already closed. */ }
      }, 1500);
      pending.set(key, {resolve, timeout});
      try { peer.postMessage({id:key, path, report:{...report, browser}}); }
      catch { lost(peer); }
    });
  }
  return {request, get session() {return port;}};
})();
