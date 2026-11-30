import { handleUpdate, checkAll, COMMANDS } from './bot.js';
import { tg } from './telegram.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/webhook') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
        return new Response('forbidden', { status: 403 });
      }
      try {
        await handleUpdate(env, await request.json());
      } catch (e) {
        // Відповідаємо 200, щоб Telegram не повторював той самий апдейт безкінечно.
        console.error(e);
      }
      return new Response('ok');
    }

    // Одноразове налаштування: https://<worker>/setup?key=<WEBHOOK_SECRET>
    if (url.pathname === '/setup') {
      if (url.searchParams.get('key') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
      await tg(env, 'setWebhook', {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: true,
      });
      await tg(env, 'setMyCommands', { commands: COMMANDS });
      return Response.json({ ok: true, webhook: `${url.origin}/webhook` });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkAll(env));
  },
};
