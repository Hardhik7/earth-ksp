const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function createRecoveryHud(arm, relaunch, openVab) {
  const banner = byId('mission-summary');
  const button = byId('chute-control');
  const thermal = byId('thermal');
  const temperature = byId('skin-temp');
  const ablator = byId('ablator');
  const heading = byId('mission-outcome');
  const status = byId('mission-status');
  const launch = byId('summary-launch');
  const vab = byId('summary-vab');
  button.addEventListener('click', arm);
  launch.addEventListener('click', () => { banner.hidden = true; relaunch(); });
  vab.addEventListener('click', () => { banner.hidden = true; openVab(); });
  const labels = { packed: 'Arm chutes (P)', armed: 'Chutes armed', drogue: 'Drogue deployed', main: 'Main deployed' };

  return state => {
    const i = state.activeStage;
    const hasPack = state.vehicle.slice(i).some(stage => stage.chutes);
    const label = hasPack ? labels[state.chute.phase] : 'No chute pack';
    if (button.textContent !== label) button.textContent = label;
    button.disabled = state.crashed || !hasPack || state.chute.phase !== 'packed';
    thermal.hidden = state.heatFlux < 10_000 && state.skinTemperature[i] < 390;
    if (!thermal.hidden) {
      temperature.textContent = format.format(state.skinTemperature[i]) + ' K';
      ablator.textContent = format.format(state.ablator[i]) + ' kg';
    }
    const outcome = state.crashed ? state.mission.result ?? 'Crash'
      : state.landed ? state.mission.result ?? (state.lunarTouchdown ? 'Safe Touchdown' : null) : null;
    banner.hidden = !outcome;
    if (!outcome) return;
    const title = state.crashed ? 'Vehicle Lost' : 'Landed';
    const action = state.crashed ? 'Return to VAB' : 'Recover / VAB';
    if (status.textContent !== title) status.textContent = title;
    if (heading.textContent !== outcome) heading.textContent = outcome;
    if (vab.textContent !== action) vab.textContent = action;
  };
}
