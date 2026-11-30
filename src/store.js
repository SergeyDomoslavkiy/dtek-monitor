// Дані користувачів у Cloudflare KV.
//   user:<chatId>     {address, group, schedule}
//   pending:<chatId>  проміжний стан вибору адреси (живе 1 год)
//   meta:<name>       службові значення, напр. meta:groupCheck — дата останньої перевірки черг

export const getMeta = (env, name) => env.KV.get(`meta:${name}`);
export const putMeta = (env, name, value) => env.KV.put(`meta:${name}`, value);

export const getUser = (env, chatId) => env.KV.get(`user:${chatId}`, 'json');
export const putUser = (env, chatId, user) => env.KV.put(`user:${chatId}`, JSON.stringify(user));
export const deleteUser = (env, chatId) =>
  Promise.all([env.KV.delete(`user:${chatId}`), env.KV.delete(`pending:${chatId}`)]);

export const getPending = (env, chatId) => env.KV.get(`pending:${chatId}`, 'json');
export const putPending = (env, chatId, pending) =>
  env.KV.put(`pending:${chatId}`, JSON.stringify(pending), { expirationTtl: 3600 });

export async function* listUserIds(env) {
  let cursor;
  do {
    const page = await env.KV.list({ prefix: 'user:', cursor });
    for (const key of page.keys) yield key.name.slice('user:'.length);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}
