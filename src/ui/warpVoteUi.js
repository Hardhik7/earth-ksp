import { LAUNCH_SITES } from '../physics/launchSites.js';

export function createWarpVoteUi(mp, sites, vab) {
  sites.guard(id => {
    const error = mp.room?.blocked(id);
    if (error) mp.room.tell(error);
    return !error;
  });
  const bar = document.createElement('section');
  bar.className = 'warp-vote';
  bar.hidden = true;
  bar.innerHTML = '<output aria-live="polite"></output><button>Agree</button><button>Decline</button><button>Stop Warp</button>';
  const [label, agree, decline, stop] = bar.children;
  agree.onclick = () => mp.room?.vote(true);
  decline.onclick = () => mp.room?.vote(false);
  stop.onclick = () => mp.room?.stop();
  const flight = document.querySelector('.flight-rail');
  const hangar = vab.querySelector('.vab-launch');
  let lastLocks;
  return () => {
    const room = mp.room;
    const locks = JSON.stringify(room?.padLocks);
    if (locks !== lastLocks) sites.showLocks(room?.padLocks ?? {});
    lastLocks = locks;
    const vote = room?.activeVote;
    const message = vote ? `${vote.proposerCallsign} requests ${vote.targetWarp}× Warp (${vote.votes.length}/${mp.count + 1})` : room?.notice;
    bar.hidden = !message && !(room?.warpRate > 1);
    if (bar.hidden) return;
    const parent = vab.hidden ? flight : hangar;
    if (bar.parentNode !== parent) parent.prepend(bar);
    if (label.textContent !== (message || 'Shared Clock')) label.textContent = message || 'Shared Clock';
    agree.hidden = decline.hidden = !vote;
    agree.disabled = !!vote?.votes.includes(room?.self);
    stop.hidden = room.warpRate === 1;
  };
}

export function avoidOccupiedPad(room, snapshot, relocate, openVab) {
  const pad = snapshot.selectedLaunchSiteId;
  if (!snapshot.landed || !room.blocked(pad)) return;
  const free = LAUNCH_SITES.find(site => !room.blocked(site.id));
  if (!free) {
    openVab();
    room.tell('All four launch pads are in use. Select a pad when it becomes free.');
    return;
  }
  room.spawn(free.id, () => {
    relocate(free.id);
    room.tell('Moved to pad ' + free.label + ' because the original pad is in use.');
  });
}
