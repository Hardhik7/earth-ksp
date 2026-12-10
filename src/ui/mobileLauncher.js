import { graphics, presets } from '../render/graphicsSettings.js';

export async function launchFullscreen(doc = globalThis.document, screenInfo = globalThis.screen) {
  try {
    if (!doc.fullscreenElement) await doc.documentElement.requestFullscreen();
  } catch { return false; }
  try { await screenInfo?.orientation?.lock('landscape'); } catch { /* Rotation may be user-controlled. */ }
  return true;
}

export function bindInstallPrompt(env, media, buttons) {
  let prompt;
  function setPrompt(next) {
    prompt = next;
    for (const button of buttons) button.hidden = !next;
  }
  env.addEventListener('beforeinstallprompt', event => {
    if (!media.matches) return;
    event.preventDefault();
    setPrompt(event);
  });
  env.addEventListener('appinstalled', () => setPrompt(null));
  async function install() {
    const current = prompt;
    setPrompt(null);
    try { await current?.prompt(); await current?.userChoice; } catch { /* A prompt can expire. */ }
  }
  for (const button of buttons) button.onclick = install;
}

export function createMobileLauncher(media, register) {
  const get = id => document.getElementById(id);
  const launcher = get('mobile-launcher');
  const display = get('display-panel');
  const gear = get('display-toggle');
  const fullscreen = get('display-fullscreen');
  bindInstallPrompt(window, media, [get('launcher-install'), get('display-install')]);
  const pickers = [get('display-quality'), get('launcher-quality')];
  for (const picker of pickers) {
    for (const [id, preset] of Object.entries(presets)) picker.add(new Option(preset.label, id));
    picker.value = graphics.id;
    picker.onchange = () => graphics.select(picker.value);
  }
  graphics.subscribe(() => { for (const picker of pickers) picker.value = graphics.id; });
  const setOpen = register('settings', open => {
    display.hidden = !open;
    gear.setAttribute('aria-expanded', String(open));
  });
  gear.onclick = () => setOpen(display.hidden);
  get('display-close').onclick = () => setOpen(false);
  fullscreen.onclick = async () => {
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { /* Stay in the current mode. */ }
    } else if (!await launchFullscreen()) get('display-status').textContent = 'Fullscreen is unavailable in this browser.';
  };
  document.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    get('display-status').textContent = '';
  });

  if (import.meta.env?.PROD && media.matches && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {
      // Browsing and fullscreen are available even if offline installation is restricted.
    });
  }
  let dismissed = false;
  function dismiss() {
    dismissed = true;
    if (launcher.open) launcher.close();
  }
  function showLauncher() {
    if (!media.matches) {
      if (launcher.open) launcher.close();
    } else if (!launcher.open && !dismissed &&
      !window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches) launcher.showModal();
  }
  launcher.addEventListener('cancel', () => { dismissed = true; });
  launcher.addEventListener('keydown', event => event.stopPropagation());
  get('launcher-continue').onclick = dismiss;
  get('launcher-fullscreen').onclick = async () => {
    dismiss();
    await launchFullscreen();
  };
  media.addEventListener('change', showLauncher);
  showLauncher();
}
