export function createPerfHud(getPerfInfo, doc = globalThis.document) {
  const panel = doc?.getElementById('perf-hud');
  const toggleInput = doc?.getElementById('display-perf');
  let enabled = false;
  let frames = 0;
  let lastSample = 0;

  function setEnabled(next) {
    enabled = Boolean(next);
    if (panel) panel.hidden = !enabled;
    if (toggleInput) toggleInput.checked = enabled;
    frames = 0;
    lastSample = 0;
    if (enabled) renderStats(0);
  }

  function renderStats(fps) {
    if (!panel || !enabled) return;
    const info = getPerfInfo?.();
    const calls = info?.render?.calls ?? 0;
    const tris = info?.render?.triangles ?? 0;
    const geos = info?.memory?.geometries ?? 0;
    const texs = info?.memory?.textures ?? 0;
    panel.textContent = `FPS ${fps} · Calls ${calls} · Tris ${tris} · Geo/Tex ${geos}/${texs}`;
  }

  if (toggleInput) {
    toggleInput.checked = false;
    toggleInput.addEventListener('change', () => setEnabled(toggleInput.checked));
  }

  return {
    isEnabled: () => enabled,
    toggle: () => setEnabled(!enabled),
    setEnabled,
    frame(now) {
      if (!enabled) return;
      frames += 1;
      if (!lastSample) {
        lastSample = now;
        return;
      }
      const elapsed = now - lastSample;
      if (elapsed < 500) return;
      const fps = Math.round((frames * 1000) / elapsed);
      frames = 0;
      lastSample = now;
      renderStats(fps);
    },
  };
}
