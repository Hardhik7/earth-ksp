import { blueprint, decodeState, encodeState, revision, validParts } from './protocol.js';
import { interpolateMotion, interpolate, peerInSubspace, PEER_TIMEOUT_MS, syncForward } from './subspace.js';
import { createRoom } from './hardcore.js';
import { flightPresence } from './roomPads.js';

export function createMultiplayer(clock = () => performance.now()) {
  let wire, last, craft, packet, lastSent = -Infinity, targetId;
  let room;
  let callsign = 'Pilot';
  const peers = new Map();
  const api = {
    get room() { return room?.roomMode === 'hardcore' ? room : null; },
    get roomMode() { return room?.roomMode ?? 'subspace'; },
    get connected() { return !!wire; },
    get turnServerCount() { return wire?.turnServerCount; },
    get count() { return peers.size; },
    get targetId() { return targetId; },
    error: '',
    setCallsign(name) { callsign = name.trim().slice(0, 24) || 'Pilot'; },
    connect(transport, {mode = 'subspace', create = true, time = 0, snapshot, limit} = {}) {
      api.disconnect();
      wire = transport;
      api.error = '';
      room = createRoom({self:wire.id, members:() => [...peers.keys()], send, now:clock,
        callsign:() => callsign, mode, create, time});
      const active = () => wire === transport;
      wire.start({
        join(id) {
          if (!active()) return;
          if (!peers.has(id)) peers.set(id, {});
          room.join(id);
          if (craft) send(craft, id);
          if (packet) send(packet, id);
        },
        leave(id) {
          if (!active()) return;
          peers.delete(id);
          room.leave(id);
          if (targetId === id) targetId = null;
        },
        message(data, id) {
          if (!active()) return;
          const peer = peers.get(id);
          if (!peer) return;
          if (data?.room) { room.receive(data, id); return; }
          if (data?.idle === true) {
            peers.set(id, {});
            if (targetId === id) targetId = null;
          } else if (data?.parts) {
            if (validParts(data.parts) && data.revision === revision(data.parts)) peer.craft = data;
          } else {
            const state = decodeState(data, id);
            if (!state) return;
            const previous = peer.state;
            if (!previous || previous.craftRevision !== state.craftRevision || previous.soi !== state.soi
              || previous.launchSiteId !== state.launchSiteId
              || previous.simTime >= state.simTime || state.simTime - previous.simTime > 2.5) peer.samples = [];
            peer.samples.push(state);
            while (peer.samples.length > 2 && (state.simTime - peer.samples[1].simTime > 2.5
              || peer.samples.length > 128)) peer.samples.shift();
            peer.state = state;
            peer.receivedAt = clock();
          }
        },
        error(message) { if (active()) api.error = message; },
      });
      if (api.room && snapshot) room.announce(flightPresence(snapshot, callsign, limit));
    },
    disconnect() {
      const old = wire;
      wire = room = null;
      old?.close();
      peers.clear();
      targetId = null;
      reset();
    },
    idle() { api.room?.idle(); if (wire) send({idle:true}); reset(); },
    update(s, warp, now, limit = Infinity) {
      if (!wire) return;
      api.room?.announce(flightPresence(s, callsign, limit));
      const changed = last?.vehicle !== s.vehicle || last.activeStage !== s.activeStage || last.actionIndex !== s.actionIndex;
      if (!changed && now - lastSent < 1000 / 15 - 0.01) return;
      if (changed) {
        const parts = blueprint(s);
        craft = {parts, revision: revision(parts)};
        send(craft);
      }
      last = s;
      lastSent = now;
      packet = encodeState(s, wire.id, callsign, craft.revision, warp, room.roomMode);
      send(packet);
    },
    sampleTarget(time, out) {
      const peer = peers.get(targetId);
      if (!peer?.state || peer.state.crashed) return null;
      const age = clock() - peer.receivedAt;
      if (age >= PEER_TIMEOUT_MS || (!api.room && !peerInSubspace(time, peer.state, age))) return null;
      const samples = peer.samples;
      const i = sampleIndex(samples, time);
      interpolateMotion(samples[i-1], samples[i], time, out);
      out.peerId = targetId;
      out.callsign = peer.state.callsign;
      out.soi = peer.state.soi;
      out.landed = peer.state.landed;
      return out;
    },
    roster(time) {
      const rows = [];
      for (const [id, peer] of peers) {
        const ageMs = clock() - peer.receivedAt;
        if (peer.state && ageMs >= PEER_TIMEOUT_MS) {
          // The transport can still be connected. Keep its blueprint so the
          // next ordinary state packet can bring the craft back immediately.
          peer.state = peer.samples = null;
          if (targetId === id) targetId = null;
        }
        const state = peer.state;
        if (!state) { rows.push({peerId:id, idle:true}); continue; }
        const live = !!api.room || peerInSubspace(time, state, ageMs);
        if ((!live || state.crashed) && targetId === id) targetId = null;
        let sample = state;
        if (live) {
          const samples = peer.samples;
          const i = sampleIndex(samples, time);
          sample = interpolate(samples[i-1], samples[i], time);
        }
        rows.push({...sample, simTime:state.simTime, synced:live, offset:state.simTime-time,
          parts:peer.craft?.revision === state.craftRevision ? peer.craft.parts : null});
      }
      return rows;
    },
    target(id, time) {
      const peer = peers.get(id);
      targetId = targetId !== id && peer?.state && !peer.state.crashed &&
        (api.room || peerInSubspace(time, peer.state, clock() - peer.receivedAt)) ? id : null;
    },
    sync(id, simulation) {
      if (api.room) return 'Shared Clock is active.';
      const peer = peers.get(id);
      return peer?.state && clock() - peer.receivedAt < PEER_TIMEOUT_MS
        ? syncForward(simulation, peer.state.simTime) : 'Peer has left flight.';
    },
  };
  function reset() { last = craft = packet = null; lastSent = -Infinity; }
  function send(data, id) {
    const transport = wire;
    Promise.resolve(transport.send?.(data, id)).catch(error => {
      if (wire === transport) api.error = error.message;
    });
  }
  return api;
}

function sampleIndex(samples, time) {
  let i = samples.length - 1;
  while (i > 1 && samples[i-1].simTime >= time) i--;
  return i;
}
