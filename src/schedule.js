// Нормалізація, порівняння і форматування графіків.
const STATUS_NAMES = {
  ScheduleApplies: 'діє графік',
  WaitingForSchedule: 'графік ще не опубліковано',
  EmergencyShutdowns: '⚠️ аварійні відключення',
};
const SLOT_NAMES = { Definite: '🔴', Possible: '🟡' };
const WEEKDAYS = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const EMPTY_DAY = { status: 'WaitingForSchedule', outages: [] };

export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fmtTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** {дата: {status, outages: [[тип, start, end], ...]}} — без updatedOn, щоб порівнювати лише суть. */
export function normalize(groupData) {
  const days = {};
  for (const key of ['today', 'tomorrow']) {
    const day = groupData?.[key];
    if (!day) continue;
    days[day.date.slice(0, 10)] = {
      status: day.status,
      outages: (day.slots || []).filter((s) => s.type !== 'NotPlanned').map((s) => [s.type, s.start, s.end]),
    };
  }
  return days;
}

const isEmpty = (day) => !day.outages.length && day.status === 'WaitingForSchedule';

/** Дні, що змінились. Нова дата без графіка (напр. "завтра" після півночі) — не зміна. */
export const changedDays = (old, cur) =>
  Object.keys(cur).filter((d) => JSON.stringify(old?.[d] || EMPTY_DAY) !== JSON.stringify(cur[d]));

/** Чи варто сповіщати: хоча б один змінений день містить реальний графік. */
export const worthNotifying = (cur, changed) => changed.some((d) => !isEmpty(cur[d]));

export function render(group, days, changed = []) {
  const lines = [`💡 <b>Графік відключень, черга ${escapeHtml(group)}</b>`];
  for (const date of Object.keys(days).sort()) {
    const day = days[date];
    const [y, m, d] = date.split('-').map(Number);
    const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const mark = changed.includes(date) ? ' 🆕' : '';
    const status = STATUS_NAMES[day.status] || day.status;
    lines.push(`\n<b>${date.slice(8)}.${date.slice(5, 7)} (${wd})</b>${mark} — ${escapeHtml(status)}`);
    if (day.outages.length) {
      for (const [type, start, end] of day.outages) lines.push(`${SLOT_NAMES[type] || type} ${fmtTime(start)}–${fmtTime(end)}`);
    } else if (day.status === 'ScheduleApplies') {
      lines.push('🟢 відключень не заплановано');
    }
  }
  lines.push('\n🔴 відключення  🟡 можливе відключення');
  return lines.join('\n');
}
