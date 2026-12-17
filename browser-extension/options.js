chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
const el = id => document.getElementById(id);
el('id').textContent = chrome.runtime.id;
const report = message => { el('status').textContent = message; };
el('pair').onclick = async () => {
  const secret = el('secret').value.trim();
  if (secret.length < 32) return report('Enter the pairing secret from Minima.');
  if (await chrome.extension.isAllowedIncognitoAccess()) return report('Disable private browsing access for this extension first.');
  if (!await chrome.permissions.request({ permissions: ['tabs'] })) return report('Tab access was not granted.');
  await chrome.storage.local.set({ secret, browser: el('browser').value });
  el('secret').value = '';
  void chrome.runtime.sendMessage('refresh').catch(() => {});
  report('Local pairing saved. Minima must approve this extension ID and enable browser focus.');
};
el('off').onclick = async () => {
  await chrome.storage.local.remove(['secret', 'browser']);
  void chrome.runtime.sendMessage('refresh').catch(() => {});
  await chrome.permissions.remove({ permissions: ['tabs'] });
  report('Disconnected. Any active block expires in a few seconds.');
};
el('grant').onclick = async () => {
  let host;
  try { host = new URL('https://' + el('site').value.trim()).hostname; } catch { return report('Enter a domain.'); }
  if (host !== el('site').value.trim().toLowerCase() || !/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return report('Enter a domain only.');
  const allowed = await chrome.permissions.request({ permissions: ['scripting'], origins: ['https://' + host + '/*','http://' + host + '/*'] });
  report(allowed ? 'Allowed on this domain. Minima still needs an explicit blocking rule.' : 'Permission not granted.');
};