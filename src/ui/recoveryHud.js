import { setProperty } from './dom.js';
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
  launch.addEventListener('click', () => { setProperty(banner, 'hidden', true); relaunch(); });
  vab.addEventListener('click', () => { setProperty(banner, 'hidden', true); openVab(); });
  const labels = { packed: 'Arm chutes (P)', armed: 'Chutes armed', drogue: 'Drogue deployed', main: 'Main deployed' };

  return state => {
    const i = state.activeStage;
    const hasPack = state.vehicle.some((stage, j) => j >= i && stage.chutes);
    const label = hasPack ? labels[state.chute.phase] : 'No chute pack';
    setProperty(button, 'textContent', label);
    setProperty(button, 'disabled', state.crashed || !hasPack || state.chute.phase !== 'packed');
    setProperty(thermal, 'hidden', state.heatFlux < 10_000 && state.skinTemperature[i] < 390);
    if (!thermal.hidden) {
      setProperty(temperature, 'textContent', format.format(state.skinTemperature[i]) + ' K');
      setProperty(ablator, 'textContent', format.format(state.ablator[i]) + ' kg');
    }
    const outcome = state.crashed ? state.mission.result ?? 'Crash'
      : state.landed ? state.mission.result ?? (state.lunarTouchdown ? 'Safe Touchdown' : null) : null;
    setProperty(banner, 'hidden', !outcome);
    if (!outcome) return;
    const title = state.crashed ? 'Vehicle Lost' : 'Landed';
    const action = state.crashed ? 'Return to VAB' : 'Recover / VAB';
    if (status.textContent !== title) status.textContent = title;
    if (heading.textContent !== outcome) heading.textContent = outcome;
    if (vab.textContent !== action) vab.textContent = action;
  };
}
