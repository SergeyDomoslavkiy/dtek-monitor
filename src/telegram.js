export class TelegramError extends Error {
  constructor(method, status, description) {
    super(`Telegram ${method} ${status}: ${description}`);
    this.status = status;
  }
}

export async function tg(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new TelegramError(method, res.status, data.description);
  return data.result;
}

export const send = (env, chatId, text, extra = {}) =>
  tg(env, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

export const buttons = (items) => ({
  reply_markup: { inline_keyboard: items.map(([text, data]) => [{ text, callback_data: data }]) },
});
