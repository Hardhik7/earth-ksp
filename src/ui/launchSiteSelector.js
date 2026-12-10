import { DEFAULT_LAUNCH_SITE_ID, getLaunchSite, LAUNCH_SITES } from '../physics/launchSites.js';

export function bindLaunchSiteSelectors(...selectors) {
  let selectedId = DEFAULT_LAUNCH_SITE_ID;
  const options = LAUNCH_SITES.map(site =>
    `<option value="${site.id}" title="${site.name} · ${site.coordinates}">${site.label}</option>`).join('');
  for (const select of selectors) {
    select.innerHTML = options;
    select.value = selectedId;
    select.addEventListener('change', () => {
      selectedId = getLaunchSite(select.value).id;
      for (const other of selectors) other.value = selectedId;
    });
  }
  return { get value() { return selectedId; } };
}
