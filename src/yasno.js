// Публічний API YASNO: адреси і графіки відключень ДнЕМ по чергах.
const API = 'https://app.yasno.ua/api/blackout-service/public/shutdowns';

async function getJson(url, params) {
  if (params) url += '?' + new URLSearchParams(params);
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'dtek-monitor-bot/1.0' } });
  if (!res.ok) throw new Error(`YASNO ${res.status}: ${url}`);
  return res.json();
}

export function yasno(env) {
  const regionId = env.REGION_ID || '3'; // Дніпро
  const dsoId = env.DSO_ID || '301'; // ДнЕМ (303 — ЦЕК)
  const addr = (endpoint, params) =>
    getJson(`${API}/addresses/v2/${endpoint}`, { regionId, dsoId, ...params });

  return {
    cities: (query) => addr('cities', { query }),
    streets: (cityId, query) => addr('streets', { cityId, query }),
    houses: (streetId, query) => addr('houses', { streetId, query }),
    async group(cityId, streetId, houseId) {
      const g = await addr('group', { cityId, streetId, houseId });
      return `${g.group}.${g.subgroup}`;
    },
    plannedOutages: () => getJson(`${API}/regions/${regionId}/dsos/${dsoId}/planned-outages`),
  };
}
