const appId = 'earth-ksp-flight-v1';
export function normalizeRoom(input) {
  const code = input.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,23}$/.test(code)) throw new Error('Use 3–24 letters, numbers or hyphens.');
  return code;
}

function localRoom(code) {
  if (!globalThis.BroadcastChannel) throw new Error('BroadcastChannel is unavailable.');
  const channel = new BroadcastChannel(appId + '/' + code);
  const id = crypto.randomUUID();
  const peers = new Map();
  let timer;
  const post = (kind, data, target) => channel.postMessage({kind, data, target, id});
  return {
    id,
    start(h) {
      channel.onmessage = ({data: m}) => {
        if (!m || typeof m.id !== 'string' || (m.target && m.target !== id) || m.id === id) return;
        if (m.kind === 'leave') {
          if (peers.delete(m.id)) h.leave(m.id);
          return;
        }
        const fresh = !peers.has(m.id);
        peers.set(m.id, Date.now());
        if (fresh) h.join(m.id);
        if (m.kind === 'hello') post('present', null, m.id);
        if (m.kind === 'data') h.message(m.data, m.id);
      };
      post('hello');
      timer = setInterval(() => {
        post('present');
        for (const [peer, seen] of peers) if (Date.now() - seen > 90000) {
          peers.delete(peer);
          h.leave(peer);
        }
      }, 3000);
    },
    send: (data, target) => post('data', data, target),
    close() { clearInterval(timer); post('leave'); channel.close(); },
  };
}

export async function openTransport(mode, input) {
  const code = normalizeRoom(input);
  if (mode === 'local') return localRoom(code);
  if (mode !== 'online') throw new Error('Unknown room transport.');
  if (!globalThis.RTCPeerConnection) throw new Error('This browser lacks WebRTC.');
  const {joinRoom} = await import('trystero');
  const room = joinRoom({appId, identity: 'none'}, code);
  try {
    const action = room.makeAction('flight');
    const {peerId: id} = await room.getSelf();
    return {
      id,
      start(h) {
        action.onMessage((data, {peerId}) => h.message(data, peerId));
        room.onPeerLeave(({peerId}) => h.leave(peerId));
        room.onPeerJoin(({peerId}) => h.join(peerId), {replay: true});
        room.onError(error => h.error(error.message));
      },
      send: (data, target) => action.send(data, {target}),
      close: () => room.leave(),
    };
  } catch (error) {
    await room.leave();
    throw error;
  }
}
