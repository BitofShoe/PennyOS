'use strict';

// From "tomorrow at 9" to a moment on this PC's clock, and on to the next one for things
// that repeat. Works in local time, so 9:00 stays 9:00 when the clocks change.

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const REPEATS = ['none', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly'];
const MINUTE = 60_000;

const at = (day, hours, minutes) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
const plusDays = (day, count) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + count, day.getHours(), day.getMinutes());
const isWeekday = (day) => day.getDay() > 0 && day.getDay() < 6;

function readTime(value = '') {
  const text = String(value).trim().toLowerCase();
  if (!text) return null;
  if (text === 'noon') return [12, 0];
  if (text === 'midnight') return [0, 0];
  const match = text.match(/^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] || 0);
  if (match[3]) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (match[3][0] === 'p' ? 12 : 0);
  }
  return hours < 24 && minutes < 60 ? [hours, minutes] : null;
}

function readDay(value = '', now) {
  const text = String(value).trim().toLowerCase().replace(/^(?:on|this|next)\s+/, '');
  if (!text) return null;
  if (text === 'today' || text === 'tonight') return at(now, 0, 0);
  if (text === 'tomorrow') return plusDays(at(now, 0, 0), 1);
  const named = DAYS.findIndex((day) => day === text || day.slice(0, 3) === text);
  if (named >= 0) return plusDays(at(now, 0, 0), ((named - now.getDay() + 7) % 7) || 7);
  const match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return day.getMonth() === Number(match[2]) - 1 ? day : null;
}

// "remind me", "in ten minutes", "at 6", "every morning": the message names a later moment.
const NUMBER = '(?:\\d+|an?|half an|a few|a couple(?: of)?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty)';
const LATER = new RegExp([
  '\\b(?:remind|wake) me\\b',
  `\\bin ${NUMBER}(?: more)? (?:minutes?|mins?|hours?|days?|weeks?)\\b`,
  '\\b(?:at|by|around) (?:noon|midnight|\\d{1,2}[:.]\\d{2}|\\d{1,2} ?(?:am|pm|o.?clock|tonight|tomorrow|today|in the)|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\\s*(?:$|[,.!?;]|o.?clock|sharp|tonight|tomorrow|today|in the)))',
  '^at (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\b',
  `\\b(?:every|each) (?:morning|evening|night|day|weekday|weekend|week|month|hour|${DAYS.join('|')})\\b`,
  '\\b(?:tomorrow|tonight|later today)\\b',
].join('|'), 'i');
const namesLater = (text = '') => LATER.test(text);

// "every weekday" often lands in the date, though it says how often. Gives back both parts.
const OFTEN = { weekday: 'weekdays', weekdays: 'weekdays', 'mon-fri': 'weekdays', 'monday-friday': 'weekdays', 'monday to friday': 'weekdays', day: 'daily', daily: 'daily', everyday: 'daily', hour: 'hourly', hourly: 'hourly', week: 'weekly', weekly: 'weekly', month: 'monthly', monthly: 'monthly' };
function splitOften({ date = '', repeat = 'none' } = {}) {
  const text = String(date).trim().toLowerCase();
  const name = text.replace(/^(?:every|each|on)\s+/, '');
  const set = REPEATS.includes(repeat) && repeat !== 'none' ? repeat : '';
  if (OFTEN[name]) return { date: '', repeat: set || OFTEN[name] };
  if (/^(?:every|each)\s/.test(text) && DAYS.includes(name)) return { date: name, repeat: set || 'weekly' };
  return { date, repeat: set || 'none' };
}

// "In an hour, find me ..." when she forgot to pass it on. 0 when they said no such thing, or two.
function minutesNamed(text = '') {
  const count = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'half an': 0.5, 'a couple of': 2 };
  const found = [...String(text).toLowerCase().matchAll(/\bin (half an|a couple of|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|\d{1,3}) ?(minutes?|mins?|hours?)\b/g)];
  if (found.length !== 1) return 0;
  return Math.round((count[found[0][1]] ?? Number(found[0][1])) * (found[0][2].startsWith('h') ? 60 : 1));
}

// Returns a time in ms, or throws a sentence the model can act on.
function resolveWhen({ in_minutes: inMinutes = 0, date = '', time = '', repeat = 'none' } = {}, now = new Date()) {
  const minutes = Number(inMinutes) || 0;
  if (minutes > 0 && !date && !time) {
    if (minutes > 366 * 24 * 60) throw new Error('That is more than a year away. Give a date instead.');
    return now.getTime() + Math.round(minutes * MINUTE);
  }
  if (!date && !time) {
    if (repeat === 'hourly') return now.getTime() + 60 * MINUTE;
    throw new Error('Say when: in_minutes, or a time, or a date with a time.');
  }
  const clock = time ? readTime(time) : [9, 0];
  if (!clock) throw new Error(`"${time}" is not a time. Use 24-hour HH:MM, like 18:30.`);
  if (date) {
    const day = readDay(date, now);
    if (!day) throw new Error(`"${date}" is not a date. Use YYYY-MM-DD.`);
    const moment = at(day, ...clock).getTime();
    if (moment > now.getTime()) return moment;
    if (repeat !== 'none') return nextTime(moment, repeat, now.getTime());
    throw new Error(`That has already passed: it is ${describeWhen(now.getTime(), now)} now. Ask them which day they mean.`);
  }
  let moment = at(now, ...clock);
  while (moment.getTime() <= now.getTime() || (repeat === 'weekdays' && !isWeekday(moment))) moment = plusDays(moment, 1);
  return moment.getTime();
}

function nextTime(from, repeat, now, dayOfMonth = new Date(from).getDate()) {
  let next = new Date(from);
  for (let step = 0; next.getTime() <= now && step < 20_000; step += 1) {
    if (repeat === 'hourly') next = new Date(next.getTime() + (Math.floor((now - next.getTime()) / (60 * MINUTE)) + 1) * 60 * MINUTE);
    else if (repeat === 'daily') next = plusDays(next, 1);
    else if (repeat === 'weekdays') do next = plusDays(next, 1); while (!isWeekday(next));
    else if (repeat === 'weekly') next = plusDays(next, 7);
    else if (repeat === 'monthly') {
      const last = new Date(next.getFullYear(), next.getMonth() + 2, 0).getDate();
      next = new Date(next.getFullYear(), next.getMonth() + 1, Math.min(dayOfMonth, last), next.getHours(), next.getMinutes());
    } else return 0;
  }
  return next.getTime();
}

function describeWhen(moment, now = new Date()) {
  const day = new Date(moment);
  const clock = day.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const apart = Math.round((at(day, 0, 0) - at(now, 0, 0)) / (24 * 60 * MINUTE));
  if (apart === 0) return `today at ${clock}`;
  if (apart === 1) return `tomorrow at ${clock}`;
  if (apart === -1) return `yesterday at ${clock}`;
  const options = { weekday: 'long', day: 'numeric', month: 'long', ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) };
  return `${day.toLocaleDateString('en-US', options)} at ${clock}`;
}

module.exports = { REPEATS, describeWhen, namesLater, nextTime, minutesNamed, splitOften, resolveWhen };
