import { graphics, presets } from '../render/graphicsSettings.js';

export function bindGraphicsUi(get) {
  const cap = get('fps-cap');
  cap.value = graphics.fpsCap;
  cap.onchange = () => graphics.setFpsCap(cap.value);
  const pickers = [get('display-quality'), get('launcher-quality')];
  for (const picker of pickers) {
    for (const [id, preset] of Object.entries(presets)) picker.add(new Option(preset.label, id));
    picker.value = graphics.id;
    picker.onchange = () => graphics.select(picker.value);
  }
  graphics.subscribe(() => { for (const picker of pickers) picker.value = graphics.id; });
}
