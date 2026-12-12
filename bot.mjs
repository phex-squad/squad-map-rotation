import fs from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { schedule, sync } from './rotation.mjs';

const [file, option] = process.argv.slice(2);
if (!file || (option && option !== '--check')) {
  console.error('node bot.mjs config.json [--check]');
  process.exit(1);
}
let config;
try {
  config = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  console.error('Не удалось прочитать конфигурацию бота. Проверьте путь и JSON.');
  process.exit(1);
}
const currentMode = schedule(config);
const pending = join(process.env.STATE_DIRECTORY || process.cwd(), 'reload.pending');
const preview = option === '--check';
let applied;
do {
  const mode = currentMode(new Date());
  if (mode === applied) {
    await sleep(5000);
    continue;
  }
  try {
    const result = await sync(config, mode, pending, preview);
    if (result) console.log(new Date().toISOString(), mode, result);
    if (preview) break;
    applied = mode;
  } catch (error) {
    applied = undefined;
    console.error(new Date().toISOString(), mode, error.message);
    if (preview) process.exit(1);
    await sleep(30000);
  }
} while (true);
