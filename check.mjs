import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { schedule, sync, edit } from './rotation.mjs';

const list = 'LayerList';
const vote = 'LayerList_Vote';
const config = {
  layerListAt: '06:00', voteAt: '18:00', timeZone: 'Europe/Moscow',
  serverCfg: join(tmpdir(), 'Server.cfg'), rcon: { host: '127.0.0.1', port: 21114, password: 'test' }
};

test('Moscow boundaries, overnight and invalid config', () => {
  const times = ['02:59', '03:00', '14:59', '15:00', '21:00'].map(t => new Date('2026-12-13T' + t + ':00Z'));
  assert.deepEqual(times.map(schedule(config)), [vote, list, list, vote, vote]);
  assert.deepEqual(times.map(schedule({...config, layerListAt:'18:00', voteAt:'06:00'})), [list,vote,vote,list,list]);
  for (const voteAt of ['06:00', '24:00', '11:60']) assert.throws(() => schedule({...config, voteAt}));
});

function settings(mode) {
  const enabled = mode === vote;
  return ['MapRotationMode=' + mode, 'UseVoteFactions=' + enabled,
    'UseVoteLevel=' + enabled, 'UseVoteLayer=' + enabled].join('\r\n');
}

test('round trip and partial mismatch', () => {
  const day = Buffer.from(settings(vote));
  const night = Buffer.from(settings(list));
  assert.deepEqual(edit(day, list), night);
  assert.deepEqual(edit(night, vote), day);
  assert.equal(edit(night, list), null);
  assert.deepEqual(edit(Buffer.from(settings(list).replace('false','true')), list), night);
  for (const key of ['UseVoteFactions', 'UseVoteLevel', 'UseVoteLayer']) {
    for (const replacement of ['//' + key + '=true', key + '=unknown', key + '=true\n' + key + '=false'])
      assert.throws(() => edit(Buffer.from(settings(vote).replace(key + '=true', replacement)), list), new RegExp(key));
  }
});

test('preserves bytes and rejects ambiguous edits', () => {
  const text = '\uFEFFMapRotationMode = LayerList_Vote  // голосование\r\n#MapRotationMode=LayerList\r\n' + settings(vote).slice(settings(vote).indexOf('UseVote'));
  assert.deepEqual(edit(Buffer.from(text), list), Buffer.from(text.replace(vote, list).replaceAll('true', 'false')));
  for (const bad of ['', '// MapRotationMode=LayerList', 'MapRotationMode=Other', text+'\nMapRotationMode=LayerList'])
    assert.throws(() => edit(Buffer.from(bad), list));
});

function response(id, type, body = '') {
  const data = Buffer.alloc(14 + body.length);
  data.writeInt32LE(data.length - 4);
  data.writeInt32LE(id, 4);
  data.writeInt32LE(type, 8);
  data.write(body, 12);
  return data;
}

test('preview, failed login, retry, no duplicate, reverse switch and denied command', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'rotation-'));
  t.after(() => fs.rmSync(dir, { recursive:true }));
  const path = join(dir, 'server.cfg');
  const pending = join(dir, 'reload.pending');
  fs.writeFileSync(path, settings(vote));
  const commands = [];
  let deny = false;
  const server = createServer(socket => {
    let buf = Buffer.alloc(0);
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4 && buf.length >= buf.readInt32LE()+4) {
        const length = buf.readInt32LE()+4;
        const body = buf.toString('utf8', 12, length-2);
        const type = buf.readInt32LE(8);
        buf = buf.subarray(length);
        if (type === 3) {
          const auth = response(body === 'test' ? 2 : -1, 2);
          socket.write(auth.subarray(0, 3));
          socket.write(auth.subarray(3));
        } else if (body) {
          commands.push([body, fs.readFileSync(path, 'utf8')]);
        } else {
          socket.write(Buffer.concat([response(1,0,deny ? 'Permission denied' : 'OK'), response(2,0)]));
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const cfg = {...config, serverCfg:path, rcon:{...config.rcon, port:server.address().port, password:'wrong'}};
  await sync(cfg, list, pending, true);
  assert.equal(fs.readFileSync(path,'utf8'), settings(vote));
  await assert.rejects(sync(cfg,list,pending), /авторизации/);
  assert.ok(fs.existsSync(pending));
  cfg.rcon.password = 'test';
  await sync(cfg,list,pending);
  await sync(cfg,list,pending);
  assert.equal(fs.existsSync(pending), false);
  await sync(cfg,vote,pending);
  assert.deepEqual(commands, [list,vote].map(mode => ['AdminReloadServerConfig',settings(mode)]));
  deny = true;
  await assert.rejects(sync(cfg,list,pending), /отклонил/);
  assert.ok(fs.existsSync(pending));
});
