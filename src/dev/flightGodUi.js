import {
  advanceSimTime, buildCameraTeleport, buildCustomTeleport, buildPresetState,
} from './godMode.js';
import { createGodModeUi } from './godModeUi.js';

export function bindGodUi(rail, getSimulation, doTeleport, cheats, actions, getRenderer, drawers, multiplayer) {
  return createGodModeUi(rail, {
    onPreset: id => {
      const snapshot = getSimulation().snapshot();
      const teleport = () => doTeleport(buildPresetState(id, snapshot.time, undefined, snapshot.selectedLaunchSiteId));
      if (id === 'launchpad' && multiplayer.room) multiplayer.room.spawn(snapshot.selectedLaunchSiteId, teleport);
      else teleport();
    },
    onCustomTeleport: opts => doTeleport(buildCustomTeleport(opts, getSimulation().snapshot().time)),
    onCheatChange: (key, value) => {
      cheats[key] = value;
      getSimulation()?.mutateState(state => {
        state.cheats = { ...cheats };
        if (key === 'infiniteFuel' && value) {
          const i = state.activeStage;
          if (state.vehicle[i]?.tank?.capacity > 0 && state.fuel[i] <= 0) state.fuel[i] = state.vehicle[i].tank.capacity;
        }
      });
    },
    onAdvanceTime: dt => multiplayer.room ? multiplayer.room.tell('Time follows the shared room clock') : getSimulation()?.mutateState(state => advanceSimTime(state, dt)),
    onToggleFreeCam: () => actions.toggleFreeCam(),
    onTeleportToCamera: () => {
      if (!getRenderer()?.isFreeCamActive?.()) return;
      doTeleport(buildCameraTeleport(getRenderer().getFreeCamPosition(), getSimulation().snapshot().time), false);
    },
  }, drawers);
}
