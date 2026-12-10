import { blueprint, decodeState, encodeState, revision, validParts } from './protocol.js';
import { interpolate, synced, syncForward } from './subspace.js';

export function createMultiplayer() {
  let wire, last, craft, packet, lastSent = -Infinity, targetId;
  let callsign = 'Pilot';
  const peers = new Map();
  const api = {
    get connected() { return !!wire; },
    get count() { return peers.size; },
    get targetId() { return targetId; },
    error: '',
    setCallsign(name) { callsign = name.trim().slice(0, 24) || 'Pilot'; },
    connect(transport) {
      api.disconnect();
      wire = transport;
      api.error = '';
      const active = () => wire === transport;
      wire.start({
        join(id) {
          if (!active()) return;
          if (!peers.has(id)) peers.set(id, {});
          if (craft) send(craft, id);
          if (packet) send(packet, id);
        },
        leave(id) {
          if (!active()) return;
          peers.delete(id);
          if (targetId === id) targetId = null;
        },
        message(data, id) {
          if (!active()) return;
          const peer = peers.get(id);
          if (!peer) return;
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
              || previous.simTime >= state.simTime || state.simTime - previous.simTime > 2.5) peer.samples = [];
            peer.samples.push(state);
            while (peer.samples.length > 2 && (state.simTime - peer.samples[1].simTime > 2.5
              || peer.samples.length > 128)) peer.samples.shift();
            peer.state = state;
          }
        },
        error(message) { if (active()) api.error = message; },
      });
    },
    disconnect() {
      const old = wire;
      wire = null;
      old?.close();
      peers.clear();
      targetId = null;
      reset();
    },
    idle() { if (wire) send({idle:true}); reset(); },
    update(s, warp, now) {
      if (!wire) return;
      const changed = last?.vehicle !== s.vehicle || last.activeStage !== s.activeStage || last.actionIndex !== s.actionIndex;
      if (!changed && now - lastSent < 1000 / 15 - 0.01) return;
      if (changed) {
        const parts = blueprint(s);
        craft = {parts, revision: revision(parts)};
        send(craft);
      }
      last = s;
      lastSent = now;
      packet = encodeState(s, wire.id, callsign, craft.revision, warp);
      send(packet);
    },
    roster(time) {
      const rows = [];
      for (const [id, peer] of peers) {
        const state = peer.state;
        if (!state) { rows.push({peerId:id, idle:true}); continue; }
        const live = synced(time, state.simTime);
        if ((!live || state.crashed) && targetId === id) targetId = null;
        let sample = state;
        if (live) {
          const samples = peer.samples;
          const end = samples.findIndex(p => p.simTime >= time);
          const i = end < 0 ? samples.length - 1 : Math.min(samples.length - 1, Math.max(1, end));
          sample = interpolate(samples[i-1], samples[i], time);
        }
        rows.push({...sample, simTime:state.simTime, synced:live, offset:state.simTime-time,
          parts:peer.craft?.revision === state.craftRevision ? peer.craft.parts : null});
      }
      return rows;
    },
    target(id, time) {
      const peer = peers.get(id)?.state;
      targetId = targetId !== id && peer && !peer.crashed && synced(time, peer.simTime) ? id : null;
    },
    sync(id, simulation) {
      const state = peers.get(id)?.state;
      return state ? syncForward(simulation, state.simTime) : 'Peer has left flight.';
    },
  };
  function reset() { last = craft = packet = null; lastSent = -Infinity; }
  function send(data, id) {
    const transport = wire;
    Promise.resolve(transport.send(data, id)).catch(error => {
      if (wire === transport) api.error = error.message;
    });
  }
  return api;
}
