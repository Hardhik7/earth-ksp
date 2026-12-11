export function bindStation(multiplayer, current) {
  const stationButton = document.getElementById('station-toggle');
  stationButton.onclick = () => {
    const simulation = current();
    if (multiplayer.targetId) multiplayer.target(multiplayer.targetId, simulation.time);
    simulation.targets.toggleStation();
  };
  return snapshot => {
    const stationLabel = snapshot.station ? 'Clear Station' : 'Spawn Target Station';
    if (stationButton.textContent !== stationLabel) stationButton.textContent = stationLabel;
  };
}
