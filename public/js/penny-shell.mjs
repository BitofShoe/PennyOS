// The desktop app around the page. In an ordinary browser every call is a quiet no.
const internals = globalThis.__TAURI_INTERNALS__;

export const inDesktopApp = typeof internals?.invoke === 'function';

export async function shellCall(command, args = {}) {
  if (!inDesktopApp) return null;
  try { return await internals.invoke(command, args); } catch (error) {
    console.warn(`The desktop app did not answer "${command}".`, error);
    return null;
  }
}

export const openMini = () => (inDesktopApp
  ? shellCall('mini_show')
  : Promise.resolve(window.open('/mini.html', 'penny-mini', 'popup,width=380,height=640')));

// Settings > Penny > Mini Penny.
export function createShellSettings() {
  const block = document.getElementById('miniSettings');
  if (!block) return null;
  const boxes = [...block.querySelectorAll('[data-shell-setting]')];
  const note = document.getElementById('miniNote');
  document.getElementById('openMini')?.addEventListener('click', () => { void openMini(); });

  function render(settings) {
    for (const box of boxes) box.checked = settings?.[box.dataset.shellSetting] === true;
  }
  void (async () => {
    const info = await shellCall('shell_info');
    if (!info) {
      for (const box of boxes) { box.disabled = true; box.closest('label').hidden = true; }
      note.textContent = inDesktopApp ? 'The desktop app did not answer. Restart PennyOS to use these.' : 'The tray icon and Windows notifications come with the desktop app.';
      return;
    }
    render(info.settings);
  })();
  for (const box of boxes) {
    box.addEventListener('change', async () => {
      const settings = await shellCall('shell_set', { patch: { [box.dataset.shellSetting]: box.checked } });
      if (settings) render(settings);
      else box.checked = !box.checked;
    });
  }
  return { render };
}
