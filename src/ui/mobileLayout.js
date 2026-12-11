export const phoneLandscape = '(orientation: landscape) and (pointer: coarse), (orientation: landscape) and (hover: none) and (max-width: 920px) and (max-height: 540px)';

export function mobilePanels() {
  let panel = '', navball = false;
  return {
    get panel() { return panel; },
    get navball() { return navball; },
    toggle(name) { panel = name === panel ? '' : name; return panel; },
    toggleNavball() { return navball = !navball; },
    reset() { panel = ''; navball = false; },
  };
}
