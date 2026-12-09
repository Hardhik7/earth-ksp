import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import { nearestNode, radialSurface, stackNodes } from './snap.js';
import { nodeMarkers, placementGhost } from './overlays.js';

export function createViewport({ canvas, scene, camera, center, actions }) {
  const ray = new Raycaster(), ndc = new Vector2(), plane = new Plane();
  const pos = new Vector3(), direction = new Vector3();
  const tip = canvas.ownerDocument.createElement('div');
  tip.className = 'vab-tooltip';
  tip.hidden = true;
  canvas.parentElement.append(tip);
  let model, nodes = [], markers, ghost, pointer, held, options, selected;
  let stageKeys = new Set();
  let hover, target, snapPoint, upperFace = false, pointerChanged = true;
  function resetSlot() {
    target = null;
    snapPoint = null;
    upperFace = false;
    pointerChanged = true;
  }
  function setModel(next, vehicle) {
    model = next;
    nodes = stackNodes(vehicle);
    markers?.dispose();
    markers = nodeMarkers(scene, nodes);
    resetSlot();
  }
  function configure(next, settings, selection) {
    if (held !== next) {
      resetSlot();
      ghost?.dispose();
      ghost = next ? placementGhost(scene) : null;
    }
    held = next;
    options = settings;
    selected = selection;
  }
  function refresh(width, height, now) {
    camera.updateMatrixWorld();
    model.advance(now ?? 0);
    markers.group.visible = Boolean(held && !held.radial);
    hover = null;
    tip.hidden = true;
    if (pointer) {
      ndc.set(pointer.x / width * 2 - 1, 1 - pointer.y / height * 2);
      ray.setFromCamera(ndc, camera);
    }
    if (markers.group.visible) {
      const project = () => markers.project(camera, width, height, target?.index, model.liftAt, upperFace);
      const projected = project();
      if (pointerChanged) {
        const near = pointer && (nearestNode(pointer, projected) ||
          (snapPoint && nearestNode(pointer, [snapPoint])));
        if (near?.index !== target?.index) {
          upperFace = target != null && near?.index > target.index;
          snapPoint = near;
        }
        target = near ? nodes[near.index] : null;
        model.openSlot(target?.index, held.height, now);
        project();
      }
    } else if (pointer) {
      const hit = model.intersect(ray);
      if (held) target = hit && radialSurface(hit.part, hit.point, hit.normal);
      else hover = hit?.part;
    } else target = null;
    pointerChanged = false;
    if (!markers.group.visible) model.openSlot(null, 0, now);
    model.highlight(hover, held ? null : selected, stageKeys);
    if (!pointer) { ghost?.hide(); return; }
    if (held) {
      plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(direction), center);
      if (!ray.ray.intersectPlane(plane, pos)) { ghost.hide(); return; }
      if (held.radial) {
        const parts = held.radialPreview(target, options);
        if (target) pos.set(0, 0, 0);
        else {
          const anchor = parts.find(p => p.key === held.anchorKey) ?? parts[0];
          pos.sub(new Vector3(anchor.x, anchor.y, anchor.z));
        }
        ghost.show(parts, target ? target.parent + '/' + options.symmetry : 'loose', pos, Boolean(target));
      } else {
        if (target) pos.set(0, target.y + held.height / 2, 0);
        else if (held.anchorKey) pos.y -= held.stackParts.find(p => p.key === held.anchorKey).y;
        ghost.show(held.stackParts, held.id, pos, Boolean(target));
      }
    } else if (hover) {
      tip.textContent = hover.name + ' · ' + hover.dryMass.toLocaleString() + ' kg dry';
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, pointer.x + 12)) + 'px';
      tip.style.top = Math.max(0, Math.min(height - tip.offsetHeight, pointer.y + 14)) + 'px';
    }
  }
  return { setModel, configure, refresh,
    hit: () => !held && hover,
    highlight(keys) { stageKeys = keys; },
    release() { if (held && target) actions.drop(target); else actions.discard(); },
    get previewHeight() { return held && !held.radial && target ? held.height : 0; },
    get heldHeight() { return held && !held.radial ? held.height : 0; },
    point(value) {
      pointerChanged ||= value?.x !== pointer?.x || value?.y !== pointer?.y;
      pointer = value;
    },
    click() {
      if (held && target) actions.drop(target);
      else if (!held && hover) actions.pick(hover);
    },
  };
}
