chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
const el = id => document.getElementById(id);
el('id').textContent = chrome.runtime.id;
const report = message => { el('status').textContent = message; };
if (navigator.userAgent.includes('Edg/')) el('browser').value = 'edge';
el('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(chrome.runtime.id); report('Extension ID copied. Paste it into Minima.'); }
  catch { report('Could not copy automatically. Select and copy the extension ID above.'); }
};
el('pair').onclick = async () => {
  const secret = el('secret').value.trim().replace(/^MINIMA-FOCUS-V1:/, '');
  if (!/^[A-Za-z0-9_-]{32,80}$/.test(secret)) return report('Paste the pairing code from Minima.');
  if (await chrome.extension.isAllowedIncognitoAccess()) return report('Disable private browsing access for this extension first.');
  if (!await chrome.permissions.request({ permissions: ['tabs'] })) return report('Tab access was not granted.');
  await chrome.storage.local.set({ secret, browser: el('browser').value });
  el('secret').value = '';
  void chrome.runtime.sendMessage('refresh').catch(() => {});
  report('Local pairing saved. Approve this extension ID in Minima to finish.');
};
el('off').onclick = async () => {
  await chrome.storage.local.remove(['secret', 'browser']);
  void chrome.runtime.sendMessage('refresh').catch(() => {});
  await chrome.permissions.remove({ permissions: ['tabs', 'scripting'], origins: ['https://*/*', 'http://*/*'] }).catch(() => {});
  report('Disconnected. Any active block expires in a few seconds.');
};
el('youtube').onclick = async () => {
  const allowed = await chrome.permissions.request({ permissions: ['scripting'], origins: ['https://www.youtube.com/*', 'https://youtube.com/*'] });
  report(allowed ? 'YouTube access granted. Select your YouTube policy in Minima.' : 'YouTube access was not granted.');
};
el('grant').onclick = async () => {
  let host;
  try { host = new URL('https://' + el('site').value.trim()).hostname; } catch { return report('Enter a domain.'); }
  if (host !== el('site').value.trim().toLowerCase() || !/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return report('Enter a domain only.');
  const allowed = await chrome.permissions.request({ permissions: ['scripting'], origins: ['https://' + host + '/*','http://' + host + '/*'] });
  report(allowed ? 'Allowed on this domain. Minima still needs an explicit blocking rule.' : 'Permission not granted.');
};
