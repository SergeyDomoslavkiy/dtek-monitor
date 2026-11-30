// Смоук-тест: справжній YASNO API, Telegram і KV — в пам'яті.
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseAddress } from '../src/bot.js';

const kv = new Map();
const KV = {
  async get(k, type) { const v = kv.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
  async put(k, v) { kv.set(k, v); },
  async delete(k) { kv.delete(k); },
  async list({ prefix }) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
};
const env = { KV, TELEGRAM_BOT_TOKEN: 'test', WEBHOOK_SECRET: 'secret', REGION_ID: '3', DSO_ID: '301' };

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.telegram.org/')) {
    const method = String(url).split('/').pop();
    const body = JSON.parse(opts.body);
    sent.push({ method, ...body });
    return Response.json({ ok: true, result: { message_id: sent.length } });
  }
  return realFetch(url, opts);
};

const CHAT = 42;
let updateId = 0;
async function post(update, secret = 'secret') {
  const res = await worker.fetch(new Request('https://bot.example/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify({ update_id: ++updateId, ...update }),
  }), env);
  return res.status;
}
const say = (text) => post({ message: { message_id: 1, chat: { id: CHAT }, text } });
const click = (data) => post({ callback_query: { id: 'cq', data, message: { message_id: 1, chat: { id: CHAT } } } });
const messages = () => sent.filter((m) => m.method === 'sendMessage');
const last = () => messages().at(-1);

// parseAddress
assert.deepEqual(parseAddress('Робоча 12'), { city: 'м. Дніпро', street: 'Робоча', house: '12' });
assert.deepEqual(parseAddress('Новомосковськ, Сонячна 5а'), { city: 'Новомосковськ', street: 'Сонячна', house: '5а' });
assert.deepEqual(parseAddress('вул. Робоча, буд. 12'), { city: 'м. Дніпро', street: 'вул. Робоча', house: '12' });
assert.equal(parseAddress('Робоча').house, null);

// Webhook без секрету відхиляється
assert.equal(await post({}, 'wrong'), 403);

// Допомога
await say('/start');
assert.match(last().text, /Надішліть адресу/);

// Неоднозначна вулиця → кнопки → будинок
await say('Яворницького 104');
console.log('> Яворницького 104\n' + last().text, last().reply_markup?.inline_keyboard.map((r) => r[0].text));
assert.ok(last().reply_markup, 'очікував кнопки вибору вулиці');
const btn = last().reply_markup.inline_keyboard.flat().find((b) => b.text === 'вул. Дмитра Яворницького');
assert.ok(btn, 'очікував кнопку «вул. Дмитра Яворницького»');
await click(btn.callback_data);
const saved = messages().find((m) => m.text.startsWith('✅'));
console.log(saved?.text ?? last().text);
assert.ok(saved, 'адреса мала зберегтися');
const user = JSON.parse(kv.get(`user:${CHAT}`));
assert.match(user.group, /^\d+\.\d+$/);

// Застарілий вибір
await click('h:1');
assert.match(last().text, /застарів/);

const cron = async () => { let done; await worker.scheduled({}, env, { waitUntil: (p) => { done = p; } }); await done; };

// Cron: без змін — нічого не надсилає (і перевіряє черги раз на добу)
let before = messages().length;
await cron();
assert.equal(messages().length, before);
assert.ok(kv.get('meta:groupCheck'), 'мала записатись дата перевірки черг');

// ДТЕК перенумерував черги: збережена черга не відповідає адресі → бот виправляє і повідомляє
const realGroup = user.group;
const wrong = realGroup === '1.1' ? '2.1' : '1.1';
kv.set(`user:${CHAT}`, JSON.stringify({ ...user, group: wrong }));
kv.delete('meta:groupCheck');
await cron();
assert.equal(JSON.parse(kv.get(`user:${CHAT}`)).group, realGroup);
assert.match(messages().at(-2).text, new RegExp(`черга тепер <b>${realGroup.replace('.', '\\.')}</b> \\(була ${wrong.replace('.', '\\.')}\\)`));
console.log('--- перенумерація:\n' + messages().at(-2).text);

// Черга зникла, адреси немає → одне попередження, без повторів
before = messages().length;
kv.set(`user:${CHAT}`, JSON.stringify({ ...user, address: null, group: '6.2' }));
await cron();
assert.equal(messages().length, before + 1);
assert.match(last().text, /більше немає/);
await cron();
assert.equal(messages().length, before + 1);
await say('/status');
assert.match(last().text, /більше немає/);
kv.set(`user:${CHAT}`, JSON.stringify(user));
before = messages().length;

// Cron: графік змінився → сповіщення з позначкою 🆕
const u = JSON.parse(kv.get(`user:${CHAT}`));
const today = Object.keys(u.schedule).sort()[0];
u.schedule[today] = { status: 'ScheduleApplies', outages: [['Definite', 0, 60]] };
kv.set(`user:${CHAT}`, JSON.stringify(u));
await cron();
assert.equal(messages().length, before + 1);
assert.match(last().text, /🆕/);
console.log('--- сповіщення:\n' + last().text);

// Ручна черга і /status
await say('/group 9.9');
assert.match(last().text, /Доступні/);
await say('/group 2.1');
assert.equal(JSON.parse(kv.get(`user:${CHAT}`)).group, '2.1');
await say('/status');
assert.match(messages().at(-2).text, /черга задана вручну/);

// /stop
await say('/stop');
assert.equal(kv.has(`user:${CHAT}`), false);

console.log('\nOK: усі перевірки пройшли');
