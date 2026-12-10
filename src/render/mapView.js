import { earthAngle } from '../physics/earthFrame.js';
import { getLaunchSite, LAUNCH_SITES, launchSitePosition } from '../physics/launchSites.js';
import { dot, sub } from '../physics/vectors.js';
import { setProperty } from '../ui/dom.js';

export function createMapLaunchpads(layer, project) {
  const markers = LAUNCH_SITES.map(site => {
    const element = layer.ownerDocument.createElement('span');
    element.className = 'map-launchpad';
    element.textContent = site.label;
    element.title = site.coordinates;
    element.hidden = true;
    layer.append(element);
    return { site, element };
  });

  return (active, photo, snapshot, cameraPosition, origin) => {
    const angle = earthAngle(snapshot.time);
    const selected = getLaunchSite(snapshot.selectedLaunchSiteId);
    for (const { site, element } of markers) {
      let pin = null;
      if (active && !photo) {
        const position = launchSitePosition(site.id, angle);
        // At the horizon the sightline lies in the pad's tangent plane.
        if (dot(position, sub(cameraPosition, position)) > 0) pin = project(position, origin);
      }
      setProperty(element, 'hidden', !pin);
      if (!pin) continue;
      element.classList.toggle('active', site === selected);
      setProperty(element.style, 'left', `${pin.x}%`);
      setProperty(element.style, 'top', `${pin.y}%`);
    }
  };
}
