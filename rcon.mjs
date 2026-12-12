import { createConnection } from 'node:net';

function packet(id, type, text) {
  const data = Buffer.alloc(Buffer.byteLength(text) + 14);
  data.writeInt32LE(data.length - 4);
  data.writeInt32LE(id, 4);
  data.writeInt32LE(type, 8);
  data.write(text, 12);
  return data;
}

export async function reload({ host, port, password }) {
  const socket = createConnection({ host, port });
  const timer = setTimeout(() => socket.destroy(new Error('Таймаут RCON')), 10000);
  try {
    socket.write(packet(2, 3, password));
    let buffer = Buffer.alloc(0);
    let loggedIn = false;
    let reply = '';
    for await (const chunk of socket) {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const size = buffer.readInt32LE();
        if (size < 10 || size > 65536) throw new Error('Некорректный пакет RCON');
        if (buffer.length < size + 4) break;
        const id = buffer.readInt32LE(4);
        const type = buffer.readInt32LE(8);
        const body = buffer.toString('utf8', 12, size + 2);
        buffer = buffer.subarray(size + 4);
        if (id === -1) throw new Error('Отказ авторизации RCON');
        if (!loggedIn) {
          if (type !== 2 || id !== 2) continue;
          loggedIn = true;
          // SquadJS uses a second empty command as the response delimiter.
          socket.write(Buffer.concat([packet(1, 2, 'AdminReloadServerConfig'), packet(2, 2, '')]));
        } else if (type === 0 || type === 2) {
          if (id === 1) reply += body;
          if (id === 2) {
            if (/error|denied|fail|unknown|invalid|not allowed|permission|unauthori|not found|unrecognized/i.test(reply))
              throw new Error('Сервер отклонил AdminReloadServerConfig');
            return;
          }
        }
      }
    }
    throw new Error('RCON закрыл соединение до конца ответа');
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}
