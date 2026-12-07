const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function createRecoveryHud(arm, relaunch, openVab) {
  const dialog = byId('mission-summary');
  const button = byId('chute-control');
  const thermal = byId('thermal');
  const temperature = byId('skin-temp');
  const ablator = byId('ablator');
  const stats = byId('mission-stats');
  const launch = byId('summary-launch');
  button.addEventListener('click', arm);
  dialog.addEventListener('cancel', event => event.preventDefault());
  launch.addEventListener('click', () => { dialog.close(); relaunch(); });
  byId('summary-vab').addEventListener('click', () => { dialog.close(); openVab(); });
  const labels = { packed: 'Arm chutes (P)', armed: 'Chutes armed', drogue: 'Drogue deployed', main: 'Main deployed' };

  return state => {
    const i = state.activeStage;
    const hasPack = state.vehicle.slice(i).some(stage => stage.chutes);
    const label = hasPack ? labels[state.chute.phase] : 'No chute pack';
    if (button.textContent !== label) button.textContent = label;
    button.disabled = !hasPack || state.chute.phase !== 'packed';
    thermal.hidden = state.heatFlux < 10_000 && state.skinTemperature[i] < 390;
    if (!thermal.hidden) {
      temperature.textContent = format.format(state.skinTemperature[i]) + ' K';
      ablator.textContent = format.format(state.ablator[i]) + ' kg';
    }
    const m = state.mission;
    if (!m.result || dialog.open) return;
    byId('mission-outcome').textContent = m.result;
    launch.textContent = m.result === 'Reentry Burnup' ? 'Reset to Launchpad' : 'Relaunch';
    const metrics = [
      ['Max altitude', format.format(m.maxAltitude) + ' m'],
      ['Orbit achieved', m.orbitAchieved ? 'Yes' : 'No'],
      ['Peak G-load', m.peakG.toFixed(1) + ' g'],
      ['Peak heating', format.format(m.peakHeating / 1000) + ' kW/m²'],
      ['Mission time', Math.floor(state.time / 60) + 'm ' + Math.floor(state.time % 60) + 's'],
    ];
    if (m.impactSpeed !== undefined) metrics.push(['Contact speed', m.impactSpeed.toFixed(1) + ' m/s']);
    stats.replaceChildren(...metrics.flatMap(([label, value]) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      return [dt, dd];
    }));
    dialog.showModal();
  };
}
