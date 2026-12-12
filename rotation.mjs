import fs from 'node:fs';
import { isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { reload } from './rcon.mjs';

export function schedule({ layerListAt, voteAt, timeZone, serverCfg, rcon }) {
  const valid = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!valid(layerListAt) || !valid(voteAt) || layerListAt === voteAt)
    throw new Error('Нужны два разных времени в формате ЧЧ:ММ');
  if (!timeZone || typeof timeZone !== 'string' || typeof serverCfg !== 'string' || !isAbsolute(serverCfg))
    throw new Error('Укажите timeZone и абсолютный путь serverCfg');
  if (typeof rcon?.host !== 'string' || !rcon.host.trim() || !Number.isInteger(rcon.port) ||
      rcon.port < 1 || rcon.port > 65535 || typeof rcon.password !== 'string' ||
      !rcon.password || rcon.password === 'CHANGE_ME' || rcon.password.includes('\0'))
    throw new Error('Проверьте адрес, порт и пароль RCON');
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit'
  });
  return date => {
    const now = clock.format(date);
    const list = layerListAt < voteAt
      ? now >= layerListAt && now < voteAt
      : now >= layerListAt || now < voteAt;
    return list ? 'LayerList' : 'LayerList_Vote';
  };
}

export function edit(data, mode) {
  // Byte-preserving conversion, including comments in legacy encodings.
  const text = data.toString('latin1');
  const start = text.startsWith('\xef\xbb\xbf') ? 3 : 0;
  const vote = mode === 'LayerList_Vote' ? 'true' : 'false';
  const values = { MapRotationMode: mode, UseVoteFactions: vote, UseVoteLevel: vote, UseVoteLayer: vote };
  let body = text.slice(start);
  for (const [key, value] of Object.entries(values)) {
    const pattern = new RegExp('^([ \\t]*' + key + '[ \\t]*=[ \\t]*)(.*)$', 'gmi');
    const lines = [...body.matchAll(pattern)];
    if (lines.length !== 1) throw new Error('Ожидалась ровно одна активная строка ' + key);
    const line = lines[0];
    const valid = key === 'MapRotationMode'
      ? /^(LayerList(?:_Vote)?)[ \t]*(?:(?:\/\/|#|;).*)?$/
      : /^(true|false)[ \t]*(?:(?:\/\/|#|;).*)?$/i;
    const match = valid.exec(line[2]);
    if (!match) throw new Error('Неизвестное значение ' + key);
    const offset = line.index + line[1].length;
    body = body.slice(0, offset) + value + body.slice(offset + match[1].length);
  }
  return body === text.slice(start) ? null : Buffer.from(text.slice(0, start) + body, 'latin1');
}

function replace(path, original, data) {
  const stat = fs.statSync(path);
  const temp = path + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      if (process.platform === 'linux') fs.fchownSync(fd, stat.uid, stat.gid);
      fs.fchmodSync(fd, stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (!fs.readFileSync(path).equals(original)) throw new Error('Конфиг изменился во время записи');
    fs.renameSync(temp, path);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export async function sync(config, mode, pending, preview = false) {
  const path = fs.realpathSync(config.serverCfg);
  const original = fs.readFileSync(path);
  const data = edit(original, mode);
  if (preview) return data ? 'Требуется смена режима' : 'Режим уже установлен';
  if (data) {
    fs.writeFileSync(pending, mode, { mode: 0o600 });
    replace(path, original, data);
  } else if (!fs.existsSync(pending)) return;
  await reload(config.rcon);
  fs.unlinkSync(pending);
  return 'Получен ответ на AdminReloadServerConfig';
}
