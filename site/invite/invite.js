(() => {
  'use strict';
  const config = window.GETGO_INVITE_CONFIG || {};
  const raw = new URLSearchParams(location.search).get('code') || '';
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  const valid = /^[A-HJ-NP-Z2-9]{8}$/.test(code);
  const input = document.getElementById('invite-code');
  const copy = document.getElementById('copy-code');
  const status = document.getElementById('copy-status');
  const help = document.getElementById('code-help');
  const open = document.getElementById('open-app');
  const download = document.getElementById('download');
  const note = document.getElementById('download-note');
  if (valid) {
    input.value = code;
    copy.hidden = false;
    open.hidden = false;
    open.href = `getgo://invite?code=${encodeURIComponent(code)}`;
  } else {
    help.textContent = raw ? 'this code doesn’t look right. ask your friend to share it again. you can still request beta access below.' : 'no code in this link. ask your friend for their eight-character code, or find it in their message.';
  }
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      status.textContent = 'code copied. keep it for signup.';
    } catch {
      input.focus(); input.select();
      status.textContent = 'the code is selected. copy it from your browser’s menu.';
    }
  });
  // Only an explicitly configured Apple distribution URL is allowed, never a URL parameter.
  let appleUrl = null;
  try {
    const url = new URL(config.downloadUrl);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'testflight.apple.com' && /^\/join\/[a-zA-Z0-9]+\/?$/.test(url.pathname) ||
       url.hostname === 'apps.apple.com' && /\/id\d+/.test(url.pathname))) appleUrl = url;
  } catch { /* No public beta link yet: use the real support contact, not a fake download. */ }
  if (appleUrl) {
    download.href = appleUrl.href;
    download.textContent = appleUrl.hostname === 'testflight.apple.com' ? 'get the GetGo beta' : 'get GetGo';
    note.textContent = 'keep your invite code. you may need to enter it after installation.';
  } else {
    const email = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+$/.test(config.supportEmail || '') ? config.supportEmail : 'atloexo@gmail.com';
    const body = 'I’d like to join the GetGo beta.' + (valid ? `\nMy friend’s invite code is ${code}.` : '');
    download.href = `mailto:${email}?subject=${encodeURIComponent('GetGo beta access')}&body=${encodeURIComponent(body)}`;
  }
})();
