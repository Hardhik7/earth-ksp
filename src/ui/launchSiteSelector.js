import { DEFAULT_LAUNCH_SITE_ID, getLaunchSite, LAUNCH_SITES } from '../physics/launchSites.js';

export function bindLaunchSiteSelectors(...selectors) {
  let allowSelection = () => true;
  let selectedId = DEFAULT_LAUNCH_SITE_ID;
  const options = LAUNCH_SITES.map(site =>
    `<option value="${site.id}" title="${site.name} · ${site.coordinates}">${site.label}</option>`).join('');
  for (const select of selectors) {
    select.innerHTML = options;
    select.value = selectedId;
    select.addEventListener('change', () => {
      const next = getLaunchSite(select.value).id;
      if (allowSelection(next)) selectedId = next;
      for (const other of selectors) other.value = selectedId;
    });
  }
  return {
    get value() { return selectedId; },
    guard(check) { allowSelection = check; },
    selectPad(id) {
      selectedId = id;
      for (const select of selectors) select.value = id;
    },
    showLocks(locks) {
      for (const select of selectors) for (const option of select.options) {
        const owner = locks[option.value];
        const label = getLaunchSite(option.value).label;
        const title = owner ? label + ' (In use: ' + owner.callsign + ')' : label;
        if (option.textContent !== title) option.textContent = title;
      }
    },
  };
}
