import { yasno } from './yasno.js';
import { normalize, changedDays, worthNotifying, render, escapeHtml } from './schedule.js';
import { tg, send, buttons, TelegramError } from './telegram.js';
import { getUser, putUser, deleteUser, getPending, putPending, listUserIds, getMeta, putMeta } from './store.js';

const DEFAULT_CITY = 'м. Дніпро';
const MAX_OPTIONS = 12;

const HELP = `Я стежу за графіком відключень ДТЕК (ДнЕМ) і пишу, коли він змінюється.

Надішліть адресу одним повідомленням:
• <code>Робоча 12</code> — у Дніпрі
• <code>Новомосковськ, Сонячна 5</code> — інший населений пункт

Команди:
/status — моя адреса і поточний графік
/group 3.1 — задати чергу вручну
/stop — видалити мої дані і не надсилати сповіщень`;

export const COMMANDS = [
  { command: 'status', description: 'Моя адреса і поточний графік' },
  { command: 'group', description: 'Задати чергу вручну, напр. /group 3.1' },
  { command: 'help', description: 'Як вказати адресу' },
  { command: 'stop', description: 'Видалити мої дані' },
];

const lc = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const CITY_PREFIX = /^(м\.|с\.|смт\.?|с-ще)\s*/i;
const STREET_PREFIX = /^(вул\.?|вулиця|просп\.?|проспект|пр\.|пров\.?|провулок|шосе|бульв?\.?|бульвар|пл\.?|площа|узвіз)\s+/i;

/** "Місто, Вулиця 12" | "Вулиця 12" | "Вулиця, 12" → {city, street, house} */
export function parseAddress(text) {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  let house = null;
  if (parts.length > 1 && /^(буд\.?\s*|б\.\s*)?\S*\d\S*$/i.test(parts.at(-1))) {
    house = parts.pop();
  } else if (parts.length) {
    const m = parts.at(-1).match(/^(.*\S)\s+(\S*\d\S*)$/);
    if (m) [, parts[parts.length - 1], house] = m;
  }
  house = house ? house.replace(/^(буд\.?|б\.)\s*/i, '') : null;
  const city = parts.length > 1 ? parts.shift() : DEFAULT_CITY;
  return { city, street: parts.join(' '), house };
}

const pickExact = (items, query, ...variants) => {
  const qs = [query, ...variants].map(lc);
  const exact = items.filter((i) => qs.includes(lc(i.value)));
  return exact.length === 1 ? exact[0] : null;
};

async function searchAddress(env, chatId, text) {
  const api = yasno(env);
  const { city: cityQuery, street: streetQuery, house } = parseAddress(text);
  if (!streetQuery || !house) {
    return send(env, chatId, 'Не розібрав адресу. Вкажіть вулицю і номер будинку, напр.: <code>Робоча 12</code>');
  }

  const cities = await api.cities(cityQuery.replace(CITY_PREFIX, ''));
  const city = pickExact(cities, cityQuery, `м. ${cityQuery}`) || (cities.length === 1 ? cities[0] : null);
  if (!city) {
    if (!cities.length) return send(env, chatId, `Не знайшов населений пункт «${escapeHtml(cityQuery)}».`);
    const list = cities.slice(0, MAX_OPTIONS).map((c) => `• ${escapeHtml(c.value)}`).join('\n');
    return send(env, chatId, `Уточніть населений пункт і надішліть адресу ще раз:\n${list}`);
  }

  const streets = await api.streets(city.id, streetQuery.replace(STREET_PREFIX, ''));
  if (!streets.length) {
    return send(env, chatId, `Не знайшов вулицю «${escapeHtml(streetQuery)}» (${escapeHtml(city.value)}).`);
  }
  const street = pickExact(streets, streetQuery) || (streets.length === 1 ? streets[0] : null);
  if (street) return chooseHouse(env, chatId, city, street, house);

  const options = streets.slice(0, MAX_OPTIONS);
  await putPending(env, chatId, { city, house, streets: options });
  return send(env, chatId, 'Оберіть вулицю:', buttons(options.map((s) => [s.value, `s:${s.id}`])));
}

async function chooseHouse(env, chatId, city, street, houseQuery) {
  const houses = await yasno(env).houses(street.id, houseQuery);
  const norm = (s) => lc(s).replace(/\s/g, '');
  const exact = houses.filter((h) => norm(h.value) === norm(houseQuery));
  if (exact.length === 1) return saveAddress(env, chatId, city, street, exact[0]);
  if (!houses.length) {
    return send(env, chatId, `Не знайшов будинок ${escapeHtml(houseQuery)} на ${escapeHtml(street.value)}.`);
  }
  const options = houses.slice(0, MAX_OPTIONS);
  await putPending(env, chatId, { city, street, houses: options });
  return send(env, chatId, `${escapeHtml(street.value)} — оберіть будинок:`,
    buttons(options.map((h) => [h.value, `h:${h.id}`])));
}

async function saveAddress(env, chatId, city, street, house) {
  const api = yasno(env);
  const group = await api.group(city.id, street.id, house.id);
  const schedule = normalize((await api.plannedOutages())[group]);
  const address = `${city.value}, ${street.value}, ${house.value}`;
  await putUser(env, chatId, { address, group, schedule });
  await send(env, chatId, `✅ Збережено: ${escapeHtml(address)}\nЧерга: <b>${group}</b>\n\nНадішлю повідомлення, коли графік зміниться.`);
  return send(env, chatId, render(group, schedule));
}

async function setGroup(env, chatId, arg) {
  const group = arg.trim();
  const data = await yasno(env).plannedOutages();
  if (!data[group]) {
    return send(env, chatId, `Вкажіть чергу у форматі <code>/group 3.1</code>. Доступні: ${Object.keys(data).join(', ')}`);
  }
  const schedule = normalize(data[group]);
  await putUser(env, chatId, { address: null, group, schedule });
  await send(env, chatId, `✅ Черга <b>${group}</b> збережена.`);
  return send(env, chatId, render(group, schedule));
}

async function showStatus(env, chatId) {
  const user = await getUser(env, chatId);
  if (!user) return send(env, chatId, `Адресу ще не збережено.\n\n${HELP}`);
  const data = await yasno(env).plannedOutages();
  const where = user.address ? escapeHtml(user.address) : 'черга задана вручну';
  if (!data[user.group]) {
    return send(env, chatId, `📍 ${where}\nЧерги <b>${escapeHtml(user.group)}</b> більше немає. ${RESEND}`);
  }
  const schedule = normalize(data[user.group]);
  await send(env, chatId, `📍 ${where}\nЧерга: <b>${user.group}</b>`);
  return send(env, chatId, render(user.group, schedule));
}

function isAllowed(env, chatId) {
  if (!env.ALLOWED_CHAT_IDS) return true;
  return env.ALLOWED_CHAT_IDS.split(',').map((s) => s.trim()).includes(String(chatId));
}

async function handleMessage(env, msg) {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();
  if (!text) return;
  if (!isAllowed(env, chatId)) return send(env, chatId, 'Доступ до бота обмежено.');

  const cmd = text.match(/^\/(\w+)(?:@\w+)?\s*(.*)$/s);
  if (!cmd) return searchAddress(env, chatId, text);
  switch (cmd[1].toLowerCase()) {
    case 'status':
      return showStatus(env, chatId);
    case 'group':
      return setGroup(env, chatId, cmd[2]);
    case 'stop':
      await deleteUser(env, chatId);
      return send(env, chatId, 'Ваші дані видалено, сповіщень більше не буде. Щоб почати знову, надішліть адресу.');
    default:
      return send(env, chatId, HELP);
  }
}

async function handleCallback(env, cq) {
  const chatId = cq.message.chat.id;
  const [kind, id] = cq.data.split(':');
  await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id });
  if (!isAllowed(env, chatId)) return;
  await tg(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id }).catch(() => {});

  const pending = await getPending(env, chatId);
  const chosen = pending?.[kind === 's' ? 'streets' : 'houses']?.find((i) => String(i.id) === id);
  if (!chosen) return send(env, chatId, 'Вибір застарів — надішліть адресу ще раз.');
  if (kind === 's') return chooseHouse(env, chatId, pending.city, chosen, pending.house);
  return saveAddress(env, chatId, pending.city, pending.street, chosen);
}

export async function handleUpdate(env, update) {
  if (update.message) return handleMessage(env, update.message);
  if (update.callback_query) return handleCallback(env, update.callback_query);
}

const RESEND = 'Надішліть адресу ще раз або задайте чергу вручну, напр. <code>/group 1.1</code>.';

/** Черга за збереженою адресою «Місто, Вулиця, Будинок»; null — адресу більше не знайдено. */
export async function resolveGroup(env, address) {
  const parts = address.split(', ');
  if (parts.length < 3) return null;
  const [cityName, houseName, streetName] = [parts[0], parts.at(-1), parts.slice(1, -1).join(', ')];
  const api = yasno(env);
  const city = pickExact(await api.cities(cityName.replace(CITY_PREFIX, '')), cityName);
  if (!city) return null;
  const street = pickExact(await api.streets(city.id, streetName.replace(STREET_PREFIX, '')), streetName);
  if (!street) return null;
  const house = pickExact(await api.houses(street.id, houseName), houseName);
  if (!house) return null;
  return api.group(city.id, street.id, house.id);
}

/** ДТЕК може перенумерувати черги: перевизначити чергу за адресою і повідомити, якщо вона змінилась. */
async function refreshGroup(env, chatId, user, data) {
  let group = null;
  if (user.address) {
    try {
      group = await resolveGroup(env, user.address);
    } catch (e) {
      console.error(`resolveGroup ${chatId}:`, e);
      return user; // збій YASNO — спробуємо наступного разу
    }
  }
  if (group && data[group]) {
    if (group === user.group && !user.lost) return user;
    const schedule = normalize(data[group]);
    const was = user.group === group ? '' : ` (була ${escapeHtml(user.group)})`;
    await send(env, chatId, `ℹ️ ДТЕК оновив черги. Ваша черга тепер <b>${group}</b>${was}.\n📍 ${escapeHtml(user.address)}`);
    await send(env, chatId, render(group, schedule));
    const { lost, ...rest } = user;
    const updated = { ...rest, group, schedule };
    await putUser(env, chatId, updated);
    return updated;
  }
  if (!data[user.group] && !user.lost) {
    await send(env, chatId, `⚠️ Черги <b>${escapeHtml(user.group)}</b> більше немає, сповіщення призупинено. ${RESEND}`);
    const updated = { ...user, lost: true };
    await putUser(env, chatId, updated);
    return updated;
  }
  return user;
}

/** Cron: перевірити графік для всіх користувачів і сповістити про зміни. */
export async function checkAll(env) {
  const data = await yasno(env).plannedOutages();
  const today = new Date().toISOString().slice(0, 10);
  const recheck = (await getMeta(env, 'groupCheck')) !== today;
  for await (const chatId of listUserIds(env)) {
    let user = await getUser(env, chatId);
    if (!user) continue;
    try {
      if (recheck || (!data[user.group] && !user.lost)) user = await refreshGroup(env, chatId, user, data);
      if (!data[user.group]) continue;
      const cur = normalize(data[user.group]);
      const changed = changedDays(user.schedule, cur);
      if (!changed.length) continue;
      if (worthNotifying(cur, changed)) await send(env, chatId, render(user.group, cur, changed));
      await putUser(env, chatId, { ...user, schedule: cur });
    } catch (e) {
      // 403 — користувач заблокував бота
      if (e instanceof TelegramError && e.status === 403) await deleteUser(env, chatId);
      else console.error(`chat ${chatId}:`, e);
    }
  }
  if (recheck) await putMeta(env, 'groupCheck', today);
}
