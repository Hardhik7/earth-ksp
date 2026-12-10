const appId = 'earth-ksp-flight-v1';
const relayUrls = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
];

const isTurnUrl = url => typeof url === 'string' && /^turns?:/i.test(url);

function turnPriority(url) {
  const [address, query] = url.toLowerCase().split('?');
  const secure = address.startsWith('turns:');
  const tcp443 = address.endsWith(':443') && new URLSearchParams(query).get('transport') === 'tcp';
  return (tcp443 ? 2 : 0) + (secure ? 1 : 0);
}

function normalizeTurnServers(payload) {
  const servers = Array.isArray(payload) ? payload : payload?.iceServers;
  if (!Array.isArray(servers)) return [];
  const byPriority = (a, b) => turnPriority(b) - turnPriority(a);
  return servers.flatMap(server => {
    const urls = (Array.isArray(server?.urls) ? server.urls : [server?.urls])
      .filter(isTurnUrl).sort(byPriority);
    if (!urls.length) return [];
    return [{urls, username: server.username, credential: server.credential}];
  }).sort((a, b) => byPriority(a.urls[0], b.urls[0]));
}

async function fetchTurnServers(url) {
  if (!url) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(url, {signal: controller.signal});
    return response.ok ? normalizeTurnServers(await response.json()) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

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

export async function openTransport(mode, input, {
  turnApiUrl = import.meta.env?.VITE_TURN_API_URL,
  loadTrystero = () => import('trystero'),
} = {}) {
  const code = normalizeRoom(input);
  if (mode === 'local') return localRoom(code);
  if (mode !== 'online') throw new Error('Unknown room transport.');
  if (!globalThis.RTCPeerConnection) throw new Error('This browser lacks WebRTC.');
  const [{joinRoom}, turnServers] = await Promise.all([loadTrystero(), fetchTurnServers(turnApiUrl)]);
  const config = {appId, identity: 'none', relayConfig: {urls: relayUrls}};
  if (turnServers.length) config.turnConfig = turnServers;
  const room = joinRoom(config, code);
  try {
    let reportError, pendingError;
    room.onError(error => {
      const message = error.code === 'peer-connect-failed'
        ? 'Could not connect to a peer. Check the network or TURN settings.'
        : error.message;
      if (reportError) reportError(message);
      else pendingError = message;
    });
    const action = room.makeAction('flight');
    const {peerId: id} = await room.getSelf();
    return {
      id,
      turnActive: turnServers.length > 0,
      turnServerCount: turnServers.length,
      start(h) {
        action.onMessage((data, {peerId}) => h.message(data, peerId));
        room.onPeerLeave(({peerId}) => h.leave(peerId));
        room.onPeerJoin(({peerId}) => h.join(peerId), {replay: true});
        reportError = h.error;
        if (pendingError) reportError(pendingError);
        pendingError = undefined;
      },
      send: (data, target) => action.send(data, {target}),
      close: () => room.leave(),
    };
  } catch (error) {
    await room.leave();
    throw error;
  }
}
