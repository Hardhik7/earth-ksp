import { normalizeRoom } from '../src/net/transport.js';

export function network() {
  const rooms = new Map(), queue = [], sent = [];
  function transport(code, id) {
    code = normalizeRoom(code);
    if (!rooms.has(code)) rooms.set(code, new Map());
    const room = rooms.get(code);
    return {
      id,
      start(handler) {
        for (const [peer,h] of room) { h.join(id); handler.join(peer); }
        room.set(id, handler);
      },
      send(data, target) {
        data = structuredClone(data);
        sent.push({data, target, id});
        queue.push(() => {
          for (const [peer,h] of room) if (peer !== id && (!target || peer === target)) h.message(structuredClone(data), id);
        });
      },
      close() { room.delete(id); for (const h of room.values()) h.leave(id); },
    };
  }
  return {transport, sent, flush() { while (queue.length) queue.shift()(); }};
}
