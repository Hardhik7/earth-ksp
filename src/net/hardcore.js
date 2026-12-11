import { claimPad, padMessage } from './roomPads.js';
import { isLaunchSiteId } from '../physics/launchSites.js';

export const WARP_RATES = [1, 2, 4, 10, 50, 100, 1000, 10000, 100_000, 1_000_000, 10_000_000];

// All timestamps on the wire are simulation epochs or durations. Peers' monotonic
// clocks have unrelated origins, including two tabs on the same computer.
export function createRoom({self, members, send, now, callsign, mode, create, time = 0}) {
  let roomMode = mode, established = create, syncGeneration = 0;
  let pendingStop;
  let lastPing = -Infinity, pingAuthority, latency = 0;
  let epoch = time, anchor = now(), warpRate = 1, activeVote = null, deadline = 0;
  let padLocks = {}, lastBroadcast = -Infinity, serial = 0, pending;
  let notice = '', noticeUntil = 0;
  const pilots = new Map();
  const ids = () => [self, ...members()].sort();
  const authority = () => ids()[0];
  const leader = () => authority() === self;
  const hardcore = () => roomMode === 'hardcore';
  const clockTime = () => epoch + (now() - anchor) * warpRate / 1000;
  const tell = message => { notice = message; noticeUntil = now() + 4500; };
  const rebase = (time, rate) => { epoch = time; anchor = now(); warpRate = rate; };
  const state = () => ({clockTime:clockTime(), warpRate, padLocks, activeVote,
    remaining: Math.max(0, deadline - now()), roomMode});
  function publish(message, acknowledgement) {
    if (message) tell(message);
    if (!leader() || !hardcore() || !established) return;
    lastBroadcast = now();
    send({room:'state', ...state(), message, acknowledgement});
  }
  function apply(data) {
    if (!Number.isFinite(data.clockTime) || data.clockTime < 0 || !WARP_RATES.includes(data.warpRate)) return;
    const vote = data.activeVote;
    if (vote && (!Array.isArray(vote.votes) || !WARP_RATES.includes(vote.targetWarp)
      || typeof vote.proposalId !== 'string' || typeof vote.proposerCallsign !== 'string')) return;
    rebase(data.clockTime + latency * data.warpRate, data.warpRate);
    padLocks = {...data.padLocks};
    activeVote = data.activeVote;
    deadline = now() + Math.min(15000, data.remaining || 0);
    if (data.message) tell(data.message);
  }
  function cancel(message) {
    activeVote = null;
    publish(message);
  }
  function stop(at = clockTime()) {
    rebase(Number.isFinite(at) ? Math.max(0, Math.min(clockTime(), at)) : clockTime(), 1);
    activeVote = null;
  }
  function evaluate() {
    if (!activeVote) return;
    if (now() >= deadline) return cancel('Warp vote expired');
    const {targetWarp, votes} = activeVote;
    const block = ids().map(id => pilots.get(id)).find(p => targetWarp > 4 && p?.reason || targetWarp > p?.maxRate);
    if (block) return cancel('Warp blocked: ' + block.callsign + ' is ' + (block.reason || 'limited to ' + block.maxRate + 'x warp'));
    if (ids().every(id => pilots.has(id) && votes.includes(id))) {
      rebase(clockTime(), targetWarp);
      cancel('Warp approved');
    } else publish();
  }
  function action(data, id) {
    if (!leader() || (!established && members().length)) return;
    if (activeVote && now() >= deadline) cancel('Warp vote expired');
    if (data.room === 'propose') {
      if (activeVote || !WARP_RATES.includes(data.rate) || data.rate <= warpRate) return;
      deadline = now() + 15000;
      activeVote = {proposalId:self + '-' + ++serial, proposerCallsign:pilots.get(id)?.callsign || 'Pilot',
        targetWarp:data.rate, votes:[id]};
      evaluate();
    } else if (data.room === 'ballot' && activeVote && activeVote.proposalId === data.id) {
      if (!data.agree) return cancel('Warp vote declined');
      if (!activeVote.votes.includes(id)) activeVote.votes.push(id);
      evaluate();
    } else if (data.room === 'claim' && isLaunchSiteId(data.pad)) {
      const error = padMessage(padLocks, data.pad, id);
      if (!error) claimPad(padLocks, id, pilots.get(id)?.callsign || 'Pilot', data.pad);
      publish();
      const reply = {room:'grant', token:data.token, error};
      if (id === self) grant(reply); else send(reply, id);
    }
  }
  function request(data) {
    if (leader()) action(data, self); else send(data, authority());
  }
  function grant(data) {
    if (!pending || pending.token !== data.token) return;
    const {spawn} = pending;
    pending = null;
    if (data.error) tell(data.error); else spawn();
  }
  function presence(id, pilot) {
    if (typeof pilot.callsign !== 'string' || typeof pilot.reason !== 'string'
      || (pilot.pad !== null && !isLaunchSiteId(pilot.pad))) return;
    pilots.set(id, pilot);
    if (!leader() || !established) return;
    claimPad(padLocks, id, pilot.callsign, pilot.pad);
    if (activeVote) evaluate(); else publish();
  }
  function announce(pilot) {
    if (JSON.stringify(pilots.get(self)) === JSON.stringify(pilot)) return;
    const before = pilots.get(self);
    if (warpRate > 1 && (pilot.powered && !before?.powered || pilot.reason && warpRate > 4 ||
        before?.soi && pilot.soi && pilot.soi !== before.soi || pilot.reason && !before?.reason)) api.stop();
    presence(self, pilot);
    send({room:'pilot', pilot});
  }
  const api = {
    get syncGeneration() { return syncGeneration; },
    get roomMode() { return roomMode; }, get authority() { return authority(); },
    get clockTime() { return clockTime(); }, get warpRate() { return warpRate; },
    get padLocks() { return padLocks; }, get activeVote() { return activeVote; },
    get notice() { return now() < noticeUntil ? notice : ''; }, tell, announce,
    get localPad() { return pilots.get(self)?.pad; },
    get self() { return self; },
    blocked: pad => padMessage(padLocks, pad, self),
    spawn(pad, spawn) {
      if (!isLaunchSiteId(pad)) return;
      const error = api.blocked(pad);
      if (error) return tell(error);
      if (pending?.pad === pad) return;
      pending = {token:++serial, spawn, pad, authority:authority()};
      request({room:'claim', pad, token:serial});
    },
    join(id) {
      send({room:'hello', established, ...state(), pilot:pilots.get(self)}, id);
    },
    leave(id) {
      if (pendingStop?.authority === id) pendingStop = null;
      pilots.delete(id);
      claimPad(padLocks, id, '', null);
      if (leader() && activeVote) cancel('Warp vote cancelled after disconnect');
      else publish();
      if (pending) request({room:'claim', pad:pending.pad, token:pending.token});
    },
    receive(data, id) {
      if (data.room === 'hello') {
        if (!established && data.established) {
          established = true;
          syncGeneration++;
          roomMode = data.roomMode === 'hardcore' ? 'hardcore' : 'subspace';
          if (hardcore()) {
            apply(data);
            const local = pilots.get(self);
            if (leader() && local) claimPad(padLocks, self, local.callsign, local.pad);
          }
        }
        if (hardcore() && data.pilot) presence(id, data.pilot);
        if (hardcore() && established && leader()) publish();
        return;
      }
      if (!established && data.room === 'state' && data.roomMode === 'hardcore' && id === authority()) {
        roomMode = 'hardcore';
        syncGeneration++;
      }
      if (!hardcore()) return;
      if (data.room === 'ping' && leader()) return send({room:'pong', sent:data.sent}, id);
      if (data.room === 'pong' && id === authority() && data.sent === lastPing) {
        latency = Math.min(1, Math.max(0, now() - data.sent) / 2000);
        return;
      }
      if (data.room === 'state' && id === authority()) {
        established = true;
        if (pendingStop?.authority === id && data.acknowledgement !== pendingStop.token) return;
        pendingStop = null;
        apply(data);
      } else if (data.room === 'stop') {
        stop(data.at); publish('Warp stopped', data.token);
      } else if (data.room === 'pilot' && data.pilot) presence(id, data.pilot);
      else if (data.room === 'grant' && id === authority()) grant(data);
      else action(data, id);
    },
    tick() {
      if (!hardcore()) return;
      if (pending && pending.authority !== authority()) {
        pending.authority = authority();
        request({room:'claim', pad:pending.pad, token:pending.token});
      }
      if (!leader()) {
        if (pingAuthority !== authority() || now() - lastPing > 3000) {
          if (pingAuthority !== authority()) latency = 0;
          pingAuthority = authority();
          lastPing = now();
          send({room:'ping', sent:lastPing}, pingAuthority);
        }
        return;
      }
      if (activeVote && now() >= deadline) cancel('Warp vote expired');
      else if (now() - lastBroadcast >= 200) publish();
    },
    propose(rate) {
      if (!WARP_RATES.includes(rate)) return;
      if (!members().length) {
        rebase(clockTime(), rate); return;
      }
      request({room:'propose', rate});
    },
    vote(agree) {
      if (activeVote) request({room:'ballot', id:activeVote.proposalId, agree});
    },
    stop(at) {
      stop(at);
      const token = self + ':' + ++serial;
      if (!leader()) pendingStop = {authority:authority(), token};
      send({room:'stop', at:clockTime(), token});
      publish('Warp stopped', token);
    },
    idle() { announce({callsign:callsign(), pad:null, reason:'', powered:false}); },
  };
  return api;
}
