export function createRightDrawers(media, showDrawerState) {
  const panels = new Map();
  const open = new Set();
  function sync() {
    if (media.matches && open.size > 1) {
      const keep = [...open].at(-1);
      for (const id of open) {
        if (id === keep) continue;
        panels.get(id)(false);
        open.delete(id);
      }
    }
    showDrawerState(media.matches && open.size > 0);
  }
  media.addEventListener('change', sync);
  return function register(id, paint) {
    panels.set(id, paint);
    return next => {
      if (next) open.add(id);
      else open.delete(id);
      paint(next);
      sync();
    };
  };
}
