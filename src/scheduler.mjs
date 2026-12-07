/**
 * Joint scheduler, independent of the UI and storage.
 *
 * Input: {startDate: "YYYY-MM-DD", days: 1..84,
 *   market: {permanent: Person[3], temporary?: Person[]},
 *   petrol: {staff: Person[]},
 *   previousShifts?: [{id, date, shift}], rules?: Rule[],
 *   jokerUsageLimit?: 1..84, allowFemaleMarketSupport?: boolean,
 *   limits?: {maxNodes, maxMs}}.
 *
 * Person: {id: string, gender?: "M"|"F", skills?: Shift[],
 *   marketSkills?: Shift[], joker?: boolean, marketSupport?: boolean, marketUsageLimit?: 1..84,
 *   preference?: "active"|"passive",
 *   annualLeave?: string[], weeklyRest?: 0..6 | {[weekStart]: date},
 *   availableDates?: string[], from?: date, to?: date}.
 * Temporary market workers may use an inclusive from/to range, an explicit
 * availableDates list, or both (intersection); omitted bounds are open.
 * Rule: {scope:"all"|"staff", staffId?: id, rule: "morning"|"evening"|
 *   "night"|"no-night"|"no-weekend-night"|"no-monday"}. Turkish legacy
 * rule codes are also accepted. Global rules apply to petrol-roster staff;
 * staff rules apply to the selected ID. Both apply at either location,
 * including Joker assignments. Morning/evening/night mean "only this base
 * shift"; interval shifts follow the corresponding morning/evening rule.
 * Skills default to all base shifts. marketSkills applies to a Joker in the
 * market; skills applies in their own location. Weekday numbers use UTC
 * Sunday=0. Weeks are consecutive seven-day blocks beginning at startDate;
 * a final partial block also requires a rest for each person with at least
 * one non-annual-leave date. A fixed date must fall within that block.
 * Annual leave never doubles as weekly rest. Temporary staff have no required
 * weekly rest, but may work at most six days in any block.
 *
 * Shifts are "night" (00-08), "morning" (08-16), "evening" (16-00),
 * "intervalMorning" (07-15) and "intervalEvening" (15-23). Interval shifts
 * may be allocated after base coverage without jeopardizing later coverage.
 * Prior shifts must precede the horizon and include the actual final shift at
 * either location. IDs are globally unique, including temporary staff.
 *
 * await generateJointSchedule(input, {onProgress, shouldCancel}) returns either
 * {ok:true, schedule, diagnostics:[]} or {ok:false, diagnostics:[...]}. The
 * schedule has startDate, weeks [{startDate,endDate}], and market/petrol
 * daily arrays. Market shifts are {night,day,evening}, petrol shifts are
 * {night,morning,evening,early,late}; all contain arrays of staff IDs.
 * Daily leave arrays contain weekly AND annual leave IDs (annual dates are
 * distinguished using the input). Each interval shift has capacity one;
 * base petrol coverage remains exactly 2/3/3.
 * Diagnostics are {date,constraint,message,needed?,available?,suggestions}.
 * Exhausted searches are not reported as infeasible. Progress and cancellation
 * are cooperative. The search yields to the event loop every 256 nodes, so a
 * worker can receive a cancellation message and update shouldCancel.
 */
const SHIFTS = {
  night: [0, 8], morning: [8, 16], evening: [16, 24],
  intervalMorning: [7, 15], intervalEvening: [15, 23]
};
const BASE = ['night', 'morning', 'evening'];
const RULES = {
  morning: 'morning', evening: 'evening', night: 'night',
  'no-night': 'no-night', 'no-weekend-night': 'no-weekend-night', 'no-monday': 'no-monday',
  sadece_sabah: 'morning', sadece_aksam: 'evening', sadece_gece: 'night',
  gece_yasak: 'no-night', haftasonu_gece_yasak: 'no-weekend-night', pazartesi_izin: 'no-monday'
};
const DAY = 86400000;
const dateRE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => typeof s === 'string' && dateRE.test(s) &&
  Number.isFinite(Date.parse(s + 'T00:00:00Z')) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const dateAt = (start, offset) => new Date(start + offset * DAY).toISOString().slice(0, 10);
const failure = (constraint, date, needed, available, fixes, message) =>
  ({constraint, date, needed, available, fixes, message});
const baseShift = shift => shift === 'intervalMorning' ? 'morning' : shift === 'intervalEvening' ? 'evening' : shift;
const availableOn = (person, date) =>
  (!person.from || date >= person.from) && (!person.to || date <= person.to) &&
  (!person.availableDates || person.availableDates.includes(date));
const follows = (oldTime, oldShift, time, shift) =>
  (time - oldTime) / 3600000 + SHIFTS[shift][0] - SHIFTS[oldShift][1] >= 8 &&
  !(time - oldTime === DAY && oldShift === 'evening' && (shift === 'morning' || shift === 'intervalMorning'));
function ruleAllows(rules, id, date, shift, petrolIds) {
  const base = baseShift(shift), weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return rules.every(r => {
    if (r.scope === 'staff' && r.staffId !== id) return true;
    if (r.scope === 'all' && !petrolIds.has(id)) return true;
    const type = RULES[r.rule];
    if (BASE.includes(type)) return base === type;
    if (type === 'no-night') return base !== 'night';
    if (type === 'no-weekend-night') return base !== 'night' || (weekday !== 0 && weekday !== 6);
    return type !== 'no-monday' || weekday !== 1;
  });
}

/** Validate the documented input; returns an array of actionable errors. */
export function validateScheduleInput(input) {
  const errors = [];
  const add = message => errors.push(failure('input', null, null, null, ['Correct the input and retry.'], message));
  if (!input || typeof input !== 'object') { add('Input must be an object.'); return errors; }
  if (!validDate(input.startDate)) add('startDate must be a valid YYYY-MM-DD date.');
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 84) add('days must be an integer from 1 to 84.');
  const permanent = input.market?.permanent, temporary = input.market?.temporary ?? [], petrol = input.petrol?.staff;
  if (!Array.isArray(permanent) || permanent.length !== 3) add('Exactly three permanent market staff are required.');
  if (!Array.isArray(temporary)) add('market.temporary must be an array.');
  if (!Array.isArray(petrol)) add('petrol.staff must be an array.');
  const ids = new Set();
  for (const [group, people] of [['permanent', permanent], ['temporary', temporary], ['petrol', petrol]]) {
    if (!Array.isArray(people)) continue;
    for (const p of people) {
      if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim()) { add(`Each ${group} person needs a nonempty id.`); continue; }
      if (ids.has(p.id)) add(`Duplicate person id: ${p.id}.`);
      ids.add(p.id);
      if (group === 'petrol' && !['M', 'F'].includes(p.gender)) add(`${p.id} must have gender M or F.`);
      if (group !== 'petrol' && p.joker === true) add(`${p.id}: only petrol staff can be Jokers.`);
      for (const field of ['skills', 'marketSkills']) {
        if (p[field] !== undefined && (!Array.isArray(p[field]) || p[field].some(s => !BASE.includes(s)))) add(`${p.id}: ${field} must be an array of base shift names.`);
      }
      if (p.annualLeave !== undefined && (!Array.isArray(p.annualLeave) || p.annualLeave.some(d => !validDate(d)))) add(`${p.id}: annualLeave must be an array of valid dates.`);
      if (p.availableDates !== undefined && (!Array.isArray(p.availableDates) || p.availableDates.some(d => !validDate(d)))) add(`${p.id}: availableDates must be an array of valid dates.`);
      if (p.from != null && !validDate(p.from)) add(`${p.id}: from must be a valid date.`);
      if (p.to != null && !validDate(p.to)) add(`${p.id}: to must be a valid date.`);
      if (p.from && p.to && p.from > p.to) add(`${p.id}: from must not be after to.`);
      if (p.weeklyRest !== undefined) {
        const w = p.weeklyRest;
        if (!(Number.isInteger(w) && w >= 0 && w <= 6) &&
            !(w && typeof w === 'object' && !Array.isArray(w) && Object.entries(w).every(([k, v]) => validDate(k) && validDate(v)))) add(`${p.id}: weeklyRest must be a weekday or a week-start-to-date map.`);
      }
      if (p.preference !== undefined && !['active', 'passive'].includes(p.preference)) add(`${p.id}: invalid preference.`);
      if (p.joker !== undefined && typeof p.joker !== 'boolean') add(`${p.id}: joker must be boolean.`);
      if (p.marketSupport !== undefined && typeof p.marketSupport !== 'boolean') add(`${p.id}: marketSupport must be boolean.`);
      if (p.marketUsageLimit !== undefined &&
          (!Number.isInteger(p.marketUsageLimit) || p.marketUsageLimit < 1 || p.marketUsageLimit > 84))
        add(`${p.id}: marketUsageLimit must be an integer from 1 to 84.`);
      if (p.leaveReturnDayShift !== undefined && typeof p.leaveReturnDayShift !== 'boolean') add(`${p.id}: leaveReturnDayShift must be boolean.`);
    }
  }
  if (ids.size > 100) add('At most 100 staff can be searched in one request.');
  if (validDate(input.startDate) && Number.isInteger(input.days) && input.days >= 1 && input.days <= 84 &&
      new Date(Date.parse(input.startDate + 'T00:00:00Z') + (input.days - 1) * DAY).getUTCFullYear() > 9999)
    add('The schedule must end by 9999-12-31.');
  if (input.rules !== undefined && !Array.isArray(input.rules)) add('rules must be an array.');
  else for (const r of input.rules ?? []) {
    if (!r || !['all', 'staff'].includes(r.scope) || !Object.hasOwn(RULES, r.rule) ||
        (r.scope === 'staff' && !ids.has(r.staffId)))
      add('Each rule needs scope all/staff, a valid rule code, and a known staffId for staff scope.');
  }
  if (input.jokerUsageLimit !== undefined &&
      (!Number.isInteger(input.jokerUsageLimit) || input.jokerUsageLimit < 1 || input.jokerUsageLimit > 84))
    add('jokerUsageLimit must be an integer from 1 to 84.');
  if (input.allowFemaleMarketSupport !== undefined && typeof input.allowFemaleMarketSupport !== 'boolean')
    add('allowFemaleMarketSupport must be a boolean.');
  if (input.previousShifts !== undefined && !Array.isArray(input.previousShifts)) add('previousShifts must be an array.');
  else {
    const seen = new Set();
    for (const p of input.previousShifts ?? []) {
      if (!p || !ids.has(p.id) || !validDate(p.date) || !Object.hasOwn(SHIFTS, p.shift) || (validDate(input.startDate) && p.date >= input.startDate))
        add('Each previous shift needs a known id, preceding date and valid shift.');
      else {
        const key = JSON.stringify([p.id, p.date]);
        if (seen.has(key)) add('Only one previous shift per person per date is allowed.');
        seen.add(key);
      }
    }
  }
  for (const k of ['maxNodes', 'maxMs']) {
    if (input.limits?.[k] !== undefined && (!Number.isInteger(input.limits[k]) || input.limits[k] < 1)) add(`${k} must be a positive integer.`);
  }
  if (input.onProgress !== undefined && typeof input.onProgress !== 'function') add('onProgress must be a function.');
  return errors;
}

async function solve(input, options) {
  const errors = validateScheduleInput(input);
  const stats = {nodes: 0, elapsedMs: 0};
  if (errors.length) return {ok: false, failure: errors[0], errors, stats};
  const started = Date.now(), maxNodes = Math.min(input.limits?.maxNodes ?? 250000, 2000000);
  const maxMs = Math.min(input.limits?.maxMs ?? 4000, 30000);
  const start = Date.parse(input.startDate + 'T00:00:00Z');
  const dates = Array.from({length: input.days}, (_, i) => dateAt(start, i));
  const permanent = input.market.permanent, temporary = input.market.temporary ?? [], petrol = input.petrol.staff;
  const rules = input.rules ?? [], temporaryIds = new Set(temporary.map(p => p.id));
  const petrolIds = new Set(petrol.map(p => p.id));
  const all = [...permanent, ...temporary, ...petrol];
  const byId = new Map(all.map(p => [p.id, p]));
  const previous = new Map(), borrowedCounts = new Map(), work = new Map(all.map(p => [p.id, 0]));
  const jokerUsageLimit = Math.min(input.jokerUsageLimit ?? 1, input.days);
  const usageLimitFor = p => Math.min(p.marketUsageLimit ?? jokerUsageLimit, input.days);
  const allowFemaleMarketSupport = input.allowFemaleMarketSupport !== false;
  const marketSupport = p => petrolIds.has(p.id) &&
    (p.joker === true || (allowFemaleMarketSupport && p.gender === 'F' && p.marketSupport === true));
  const days = dates.map(date => ({date, market: {night: null, morning: null, evening: null, weeklyRest: [], annualLeave: []},
    petrol: {night: [], morning: [], evening: [], early: [], late: [], weeklyRest: [], annualLeave: []}}));
  let stop = null, best = null, deepest = -1, currentDay = 0;
  const memo = new Set();

  for (const shift of input.previousShifts ?? []) {
    const time = Date.parse(shift.date + 'T00:00:00Z');
    const existing = previous.get(shift.id);
    if (!existing || time > existing.time) previous.set(shift.id, {time, shift: shift.shift});
    else if (time === existing.time) return {ok: false, failure: failure('input', shift.date, 1, 2, ['Provide only one previous shift per person per date.'], 'Duplicate previous shifts.'), stats};
  }
  const tick = async (day, phase) => {
    if (stop) return false;
    currentDay = Math.min(day, dates.length - 1);
    if (options.shouldCancel?.() || input.signal?.aborted) { stop = 'cancelled'; return false; }
    if (stats.nodes >= maxNodes) { stop = 'node_budget'; return false; }
    stats.nodes++;
    if (Date.now() - started >= maxMs) { stop = 'time_budget'; return false; }
    if (stats.nodes === 1 || stats.nodes % 256 === 0) {
      (options.onProgress ?? input.onProgress)?.({nodes: stats.nodes, date: dates[Math.min(day, dates.length - 1)], phase});
      await new Promise(resolve => setTimeout(resolve, 0));
      if (options.shouldCancel?.() || input.signal?.aborted) { stop = 'cancelled'; return false; }
      if (Date.now() - started >= maxMs) { stop = 'time_budget'; return false; }
    }

    return true;
  };
  const record = (day, constraint, needed, available, fixes, message) => {
    if (day >= deepest) {
      deepest = day;
      best = failure(constraint, dates[day], needed, available, fixes, message);
    }
  };
  const annual = (p, day) => (p.annualLeave ?? []).includes(dates[day]);
  const skilled = (p, shift, market) => (market && marketSupport(p) ? p.marketSkills : p.skills)?.includes(shift) ?? true;
  const eligible = (p, shift, market, day) => skilled(p, baseShift(shift), market) &&
    ruleAllows(rules, p.id, dates[day], shift, petrolIds) &&
    (!temporaryIds.has(p.id) || availableOn(p, dates[day]));
  let marketDemand = 0;
  for (let weekStart = 0; weekStart < dates.length; weekStart += 7) {
    const end = Math.min(weekStart + 7, dates.length);
    for (const p of permanent) {
      const availableDays = Array.from({length: end - weekStart}, (_, i) => weekStart + i)
        .filter(day => !annual(p, day));
      marketDemand += Array.from({length: end - weekStart}, (_, i) => weekStart + i)
        .filter(day => annual(p, day)).length;
      if (availableDays.length) marketDemand++;
    }
  }
  let marketCapacity = 0;
  for (const p of temporary) {
    for (let weekStart = 0; weekStart < dates.length; weekStart += 7) {
      const end = Math.min(weekStart + 7, dates.length);
      marketCapacity += Math.min(6, Array.from({length: end - weekStart}, (_, i) => weekStart + i)
        .filter(day => !annual(p, day) && availableOn(p, dates[day])).length);
    }
  }
  for (const p of petrol.filter(marketSupport)) {
    let availableDays = 0;
    for (let weekStart = 0; weekStart < dates.length; weekStart += 7) {
      const end = Math.min(weekStart + 7, dates.length);
      const eligibleDays = Array.from({length: end - weekStart}, (_, i) => weekStart + i)
        .filter(day => !annual(p, day) && BASE.some(shift => eligible(p, shift, true, day))).length;
      availableDays += Math.min(6, eligibleDays);
    }
    marketCapacity += Math.min(usageLimitFor(p), availableDays);
  }
  if (marketCapacity < marketDemand) {
    return {ok: false, failure: failure('market_loan_capacity', dates[0], marketDemand, marketCapacity,
      [
        `Kişi başına dönemlik kullanım sınırını artırın (şu an ${jokerUsageLimit}).`,
        ...(!allowFemaleMarketSupport ? ['Kadın benzinlik personelini ek market desteği olarak kullanma seçeneğini açın.'] : []),
        'Uygun Joker veya yeterli tarihlerde çalışabilecek geçici market personeli ekleyin.'
      ],
      `Bu dönem market için ${marketDemand} yedek vardiya gerekiyor; mevcut geçici personel, Joker ve kadın destek kapasitesi ${marketCapacity}. En az ${marketDemand - marketCapacity} vardiya eksik.`), stats};
  }
  const compatible = (p, day, shift) => {
    const prev = previous.get(p.id);
    if (!prev) return true;
    return follows(prev.time, prev.shift, start + day * DAY, shift);
  };
  const put = (p, day, shift) => {
    const old = previous.get(p.id);
    previous.set(p.id, {time: start + day * DAY, shift});
    work.set(p.id, work.get(p.id) + 1);
    return old;
  };
  const undo = (p, old) => {
    if (old) previous.set(p.id, old); else previous.delete(p.id);
    work.set(p.id, work.get(p.id) - 1);
  };

  async function week(weekStart) {
    if (weekStart === dates.length) return true;
    if (!await tick(weekStart, 'weekly-rest')) return false;
    const end = Math.min(weekStart + 7, dates.length);
    const people = [...permanent, ...petrol];
    const leave = new Map();
    const marketOff = Array(end - weekStart).fill(0);
    const petrolOff = Array(end - weekStart).fill(0);
    const womenOff = Array(end - weekStart).fill(0);
    const locals = new Map(all.map(p => [p.id, work.get(p.id)]));
    for (const p of all) work.set(p.id, 0);
    for (let d = weekStart; d < end; d++) {
      for (const p of permanent) if (annual(p, d)) marketOff[d - weekStart]++;
      days[d].market.annualLeave = permanent.filter(p => annual(p, d)).map(p => p.id);
      days[d].petrol.annualLeave = petrol.filter(p => annual(p, d)).map(p => p.id);
      if (marketOff[d - weekStart] > 2) {
        record(d, 'market_absence_limit', marketOff[d - weekStart], 2, ['Move an annual leave date or change permanent staffing.'], 'At most two permanent market staff may be absent.');
        for (const p of all) work.set(p.id, locals.get(p.id));
        return false;
      }
    }
    const candidates = new Map();
    for (const p of people) {
      const available = [];
      for (let d = weekStart; d < end; d++) {
        if (annual(p, d)) continue;
        const fixed = p.weeklyRest;
        if (typeof fixed === 'number' && new Date(start + d * DAY).getUTCDay() !== fixed) continue;
        if (fixed && typeof fixed === 'object' && fixed[dates[weekStart]] !== undefined && fixed[dates[weekStart]] !== dates[d]) continue;
        available.push(d);
      }
      if (!available.length && Array.from({length: end - weekStart}, (_, i) => weekStart + i).some(d => !annual(p, d))) {
        record(weekStart, 'fixed_weekly_rest', 1, 0, ['Choose a rest date inside the block and outside annual leave.'], `${p.id} has no eligible weekly rest day.`);
        for (const person of all) work.set(person.id, locals.get(person.id));
        return false;
      }
      if (available.length) candidates.set(p.id, available);
    }
    async function chooseLeave() {
      if (!await tick(weekStart, 'weekly-rest')) return false;
      if (leave.size === candidates.size) {
        for (let d = weekStart; d < end; d++) {
          days[d].market.weeklyRest = permanent.filter(p => leave.get(p.id) === d).map(p => p.id);
          days[d].petrol.weeklyRest = petrol.filter(p => leave.get(p.id) === d).map(p => p.id);
        }
        return await scheduleDay(weekStart);
      }
      let chosen, domain;
      for (const p of people) {
        if (!candidates.has(p.id) || leave.has(p.id)) continue;
        const isMarket = permanent.includes(p);
        const possible = candidates.get(p.id).filter(d => {
          const i = d - weekStart;
          return isMarket ? marketOff[i] < 2 : petrolOff[i] < 2 && !(p.gender === 'F' && womenOff[i]);
        });
        if (!domain || possible.length < domain.length) { chosen = p; domain = possible; }
      }
      if (!domain.length) {
        record(weekStart, 'weekly_rest_capacity', 1, 0, ['Add staff, adjust fixed rest days or annual leave, or extend the horizon.'], `No permissible weekly rest day for ${chosen.id}.`);
        return false;
      }
      const isMarket = permanent.includes(chosen);
      domain.sort((a, b) => {
        const ai = a - weekStart, bi = b - weekStart;
        const load = isMarket ? marketOff[ai] - marketOff[bi] : petrolOff[ai] - petrolOff[bi];
        const mixedPair = !isMarket && chosen.gender === 'M' ? womenOff[bi] - womenOff[ai] : 0;
        return load || mixedPair || a - b;
      });
      for (const d of domain) {
        const i = d - weekStart;
        leave.set(chosen.id, d);
        if (isMarket) marketOff[i]++; else { petrolOff[i]++; if (chosen.gender === 'F') womenOff[i]++; }
        if (await chooseLeave()) return true;
        leave.delete(chosen.id);
        if (isMarket) marketOff[i]--; else { petrolOff[i]--; if (chosen.gender === 'F') womenOff[i]--; }
        if (stop) break;
      }
      return false;
    }
    async function scheduleDay(d) {
      if (d === end) return await week(end);
      if (!await tick(d, 'coverage')) return false;
      const signature = JSON.stringify([d, [...leave], [...borrowedCounts].sort(), all.map(p => [work.get(p.id), previous.get(p.id)?.time, previous.get(p.id)?.shift])]);
      if (memo.has(signature)) return false;
      const market = days[d].market, fuel = days[d].petrol;
      const activePermanent = permanent.filter(p => leave.get(p.id) !== d && !annual(p, d));
      const pool = [...activePermanent, ...temporary, ...petrol.filter(marketSupport)];
      const used = new Set();
      const marketSlots = new Set(BASE);
      function futureMarketPossible() {
        const demands = [];
        for (let future = d + 1; future < end; future++) {
          const present = permanent.filter(p => leave.get(p.id) !== future && !annual(p, future));
          const missing = 3 - present.length;
          const forced = BASE.filter(shift => !present.some(p => eligible(p, shift, true, future) ||
            (p.leaveReturnDayShift && shift !== 'night')));
          if (forced.length > missing) {
            record(future, 'market_future_coverage', forced.length, missing,
              ['Adjust permanent staff skills or leave days.'], 'Too many market shifts lack an eligible permanent worker.');
            return false;
          }
          const needed = [...forced, ...Array(missing - forced.length).fill(null)];
          for (const shift of needed) {
            const candidates = [
              ...temporary.filter(p => !annual(p, future) && (!shift ? BASE.some(s => eligible(p, s, true, future)) : eligible(p, shift, true, future)))
                .map(p => `temporary:${future}:${p.id}`),
              ...petrol.filter(p => marketSupport(p) && (borrowedCounts.get(p.id) ?? 0) < usageLimitFor(p) && leave.get(p.id) !== future &&
                !annual(p, future) && (!shift ? BASE.some(s => eligible(p, s, true, future)) : eligible(p, shift, true, future)))
                .flatMap(p => Array.from(
                  {length: usageLimitFor(p) - (borrowedCounts.get(p.id) ?? 0)},
                  (_, index) => `joker:${p.id}:${index}`
                ))
            ];
            demands.push(candidates);
          }
        }
        demands.sort((a, b) => a.length - b.length);
        const matched = new Map();
        const augment = (index, seen) => {
          for (const id of demands[index]) {
            if (seen.has(id)) continue;
            seen.add(id);
            if (!matched.has(id) || augment(matched.get(id), seen)) { matched.set(id, index); return true; }
          }
          return false;
        };
        for (let index = 0; index < demands.length; index++) {
          if (!augment(index, new Set())) {
            record(d + 1, 'market_future_coverage', demands.length, matched.size,
              ['Add skilled temporary workers or support staff, raise the usage limit, or adjust leave.'], 'Future market vacancies cannot all be covered.');
            return false;
          }
        }
        return true;
      }
      async function marketAssign() {
        if (!await tick(d, 'market')) return false;
        if (!marketSlots.size) {
          if (activePermanent.some(p => !used.has(p.id))) return false;
          return await fuelAssign();
        }
        let selected, domain;
        for (const shift of marketSlots) {
          const possible = pool.filter(p => !used.has(p.id) && !annual(p, d) && leave.get(p.id) !== d &&
            work.get(p.id) < 6 && (!marketSupport(p) || (borrowedCounts.get(p.id) ?? 0) < usageLimitFor(p)) &&
            (eligible(p, shift, true, d) || (p.leaveReturnDayShift && shift !== 'night' && d > 0 &&
              (days[d - 1].market.weeklyRest.includes(p.id) || days[d - 1].market.annualLeave.includes(p.id)) &&
              ruleAllows(rules, p.id, dates[d], shift, petrolIds))) && compatible(p, d, shift));
          if (!domain || possible.length < domain.length) { selected = shift; domain = possible; }
        }
        if (domain.length === 0) {
          record(d, 'market_coverage', 1, 0, ['Add a skilled temporary worker or eligible Joker/woman support, raise the usage limit, or adjust leave and prior shifts.'], `No eligible person for market ${selected}.`);
          return false;
        }
        const priority = p => activePermanent.includes(p) ? 0
          : temporaryIds.has(p.id) ? 1 : p.joker ? 2 : 3;
        domain.sort((a, b) => priority(a) - priority(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        marketSlots.delete(selected);
        for (const p of domain) {
          if (!activePermanent.includes(p) && activePermanent.filter(q => !used.has(q.id)).length >= marketSlots.size + 1) continue;
          used.add(p.id);
          if (marketSupport(p)) borrowedCounts.set(p.id, (borrowedCounts.get(p.id) ?? 0) + 1);
          market[selected] = p.id;
          const old = put(p, d, selected);
          if ((!marketSupport(p) || futureMarketPossible()) && await marketAssign()) return true;
          undo(p, old);
          market[selected] = null;
          if (marketSupport(p)) {
            const count = borrowedCounts.get(p.id) - 1;
            if (count) borrowedCounts.set(p.id, count);
            else borrowedCounts.delete(p.id);
          }
          used.delete(p.id);
          if (stop) break;
        }
        marketSlots.add(selected);
        return false;
      }
      async function fuelAssign() {
        if (!await tick(d, 'petrol')) return false;
        const needed = {night: 2, morning: 3, evening: 3};
        if (BASE.every(s => fuel[s].length === needed[s])) return await scheduleDay(d + 1);
        let selected, domain;
        for (const shift of BASE) {
          const remaining = needed[shift] - fuel[shift].length;
          if (!remaining) continue;
          const last = fuel[shift].length ? fuel[shift][fuel[shift].length - 1] : null;
          const women = fuel[shift].filter(id => byId.get(id).gender === 'F').length;
          const possible = petrol.filter(p => !used.has(p.id) && !annual(p, d) && leave.get(p.id) !== d &&
            work.get(p.id) < 6 && (!last || p.id > last) && eligible(p, shift, false, d) && compatible(p, d, shift) &&
            !(p.gender === 'F' && (shift === 'night' || women >= (shift === 'evening' ? 1 : 2))));
          if (possible.length < remaining) {
            record(d, `petrol_${shift}_coverage`, remaining, possible.length,
              ['Add eligible petrol staff, adjust leave, skills or previous shifts, or use fewer Jokers.'], `Insufficient eligible petrol staff for ${shift}.`);
            return false;
          }
          if (!domain || possible.length - remaining < domain.length - (needed[selected] - fuel[selected].length)) { selected = shift; domain = possible; }
        }
        domain.sort((a, b) => {
          const score = p => (selected === 'night' ? (p.preference === 'passive' ? 2 : 0) : (p.preference === 'active' ? 2 : 0)) +
            (selected === 'night' && p.preference === 'active' && fuel.night.some(id => byId.get(id).preference === 'passive') ? 3 : 0) +
            (selected === 'night' && previous.get(p.id)?.shift === 'morning' && previous.get(p.id)?.time === start + (d - 1) * DAY ? 3 : 0);
          return score(b) - score(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        });
        for (const p of domain) {
          used.add(p.id); fuel[selected].push(p.id);
          const old = put(p, d, selected);
          if (await fuelAssign()) return true;
          undo(p, old); fuel[selected].pop(); used.delete(p.id);
          if (stop) break;
        }
        return false;
      }
      if (await marketAssign()) return true;
      if (!stop && memo.size < 10000) memo.add(signature);
      return false;
    }
    const success = await chooseLeave();
    if (!success) for (const p of all) work.set(p.id, locals.get(p.id));
    return success;
  }
  const success = await week(0);
  if (success) {
    const timeline = new Map(all.map(p => [p.id, []]));
    const counts = new Map();
    for (const shift of input.previousShifts ?? [])
      timeline.get(shift.id).push({time: Date.parse(shift.date + 'T00:00:00Z'), shift: shift.shift});
    const append = (id, day, shift) => {
      timeline.get(id).push({time: start + day * DAY, shift});
      const key = `${Math.floor(day / 7)}:${id}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    for (let d = 0; d < days.length; d++) {
      for (const shift of BASE) {
        append(days[d].market[shift], d, shift);
        for (const id of days[d].petrol[shift]) append(id, d, shift);
      }
    }
    for (let d = 0; d < days.length; d++) {
      const fuel = days[d].petrol, time = start + d * DAY;
      const slots = [
        {name: 'early', shift: 'intervalMorning', gender: 'F'},
        {name: 'late', shift: 'intervalEvening', gender: 'F'}
      ];
      const candidates = petrol.filter(p =>
        p.gender === 'F' && !fuel.weeklyRest.includes(p.id) && !fuel.annualLeave.includes(p.id) &&
        (counts.get(`${Math.floor(d / 7)}:${p.id}`) ?? 0) < 6 &&
        !timeline.get(p.id).some(entry => entry.time === time));
      const edges = [];
      for (const p of candidates) {
        if (!await tick(d, 'optional')) break;
        const entries = timeline.get(p.id);
        const before = entries.filter(entry => entry.time < time).sort((a, b) => b.time - a.time)[0];
        const after = entries.filter(entry => entry.time > time).sort((a, b) => a.time - b.time)[0];
        edges.push(slots.map((slot, index) => ({slot, index})).filter(({slot}) =>
          p.gender === slot.gender && eligible(p, slot.shift, false, d) &&
          (!before || follows(before.time, before.shift, time, slot.shift)) &&
          (!after || follows(time, slot.shift, after.time, after.shift))).map(({index}) => index));
      }
      if (stop) break;
      const match = new Map();
      const augment = (index, seen) => {
        for (const slot of edges[index]) {
          if (seen.has(slot)) continue;
          seen.add(slot);
          if (!match.has(slot) || augment(match.get(slot), seen)) { match.set(slot, index); return true; }
        }
        return false;
      };
      for (let i = 0; i < candidates.length; i++) augment(i, new Set());
      for (const [slotIndex, personIndex] of match) {
        const {name, shift} = slots[slotIndex], person = candidates[personIndex];
        fuel[name].push(person.id);
        append(person.id, d, shift);
      }
    }
    if (stop === 'cancelled') {
      stats.elapsedMs = Date.now() - started;
      return {ok: false, failure: failure(stop, dates[currentDay], null, null, ['Retry when ready.'], 'Scheduling cancelled.'), stats};
    }
  }
  stats.elapsedMs = Date.now() - started;
  if (success) return {ok: true, days, stats};
  if (stop) return {ok: false, failure: failure(stop, dates[currentDay], null, null,
    stop === 'cancelled' ? ['Retry when ready.'] : ['Increase the search budget, simplify constraints, or add staff.'],
    stop === 'cancelled' ? 'Scheduling cancelled.' : 'Search budget exhausted; feasibility is unknown.'), stats};
  if (best) best.message = `Search exhausted; an encountered blocking condition: ${best.message}`;
  return {ok: false, failure: best ?? failure('constraints', dates[0], null, null,
    ['Add qualified staff or adjust leave and previous shifts.'], 'No schedule satisfies all hard constraints.'), stats};
}

function publicDiagnostic(item) {
  const {date, constraint, message, needed, available, fixes} = item;
  return {date, constraint, message,
    ...(needed == null ? {} : {needed}), ...(available == null ? {} : {available}),
    suggestions: fixes ?? []};
}

export async function generateJointSchedule(input, options = {}) {
  if (!options || typeof options !== 'object' ||
      (options.onProgress !== undefined && typeof options.onProgress !== 'function') ||
      (options.shouldCancel !== undefined && typeof options.shouldCancel !== 'function')) {
    return {ok: false, diagnostics: [publicDiagnostic(failure('input', null, null, null,
      ['Supply functions for onProgress and shouldCancel.'], 'Invalid scheduling options.'))]};
  }
  const result = await solve(input, options);
  if (!result.ok) return {ok: false, diagnostics: (result.errors ?? [result.failure]).map(publicDiagnostic)};
  const weeks = [];
  for (let i = 0; i < result.days.length; i += 7)
    weeks.push({startDate: result.days[i].date, endDate: result.days[Math.min(i + 6, result.days.length - 1)].date});
  const schedule = {
    startDate: input.startDate, weeks,
    market: result.days.map(d => ({date: d.date,
      shifts: {night: [d.market.night], day: [d.market.morning], evening: [d.market.evening]},
      leave: [...d.market.weeklyRest, ...d.market.annualLeave]})),
    petrol: result.days.map(d => ({date: d.date,
      shifts: {night: d.petrol.night, morning: d.petrol.morning, evening: d.petrol.evening, early: d.petrol.early, late: d.petrol.late},
      leave: [...d.petrol.weeklyRest, ...d.petrol.annualLeave]}))
  };
  return {ok: true, schedule, diagnostics: []};
}

/**
 * Validate a generated or manually edited public schedule against the input.
 * Returns {valid, diagnostics}; this performs no search and never mutates
 * either argument. Multiple defects can be reported for the same assignment.
 */
export function validateJointSchedule(input, schedule) {
  const invalid = validateScheduleInput(input);
  if (invalid.length) return {valid: false, diagnostics: invalid.map(publicDiagnostic)};
  const diagnostics = [];
  const add = (constraint, date, message, suggestions, needed, available) => {
    if (diagnostics.length < 500)
      diagnostics.push(publicDiagnostic(failure(constraint, date, needed, available, suggestions, message)));
  };
  const fix = ['Adjust the assignment, leave, skills or staffing and retry.'];
  const structural = () => add('schedule_format', null, 'Schedule must contain the documented dates, weeks and shift arrays.', ['Use the generated schedule format.']);
  if (!schedule || schedule.startDate !== input.startDate ||
      !Array.isArray(schedule.market) || !Array.isArray(schedule.petrol) ||
      schedule.market.length !== input.days || schedule.petrol.length !== input.days ||
      !Array.isArray(schedule.weeks) || schedule.weeks.length !== Math.ceil(input.days / 7)) {
    structural(); return {valid: false, diagnostics};
  }
  const start = Date.parse(input.startDate + 'T00:00:00Z');
  for (let w = 0; w < schedule.weeks.length; w++) {
    const week = schedule.weeks[w];
    if (!week || week.startDate !== dateAt(start, w * 7) ||
        week.endDate !== dateAt(start, Math.min(w * 7 + 6, input.days - 1))) {
      structural(); return {valid: false, diagnostics};
    }
  }
  const permanent = input.market.permanent, temporary = input.market.temporary ?? [], petrol = input.petrol.staff;
  const all = [...permanent, ...temporary, ...petrol], people = new Map(all.map(p => [p.id, p]));
  const marketIds = new Set(permanent.map(p => p.id)), tempIds = new Set(temporary.map(p => p.id));
  const petrolIds = new Set(petrol.map(p => p.id)), borrowedCounts = new Map();
  const jokerUsageLimit = Math.min(input.jokerUsageLimit ?? 1, input.days);
  const usageLimitFor = person => Math.min(person.marketUsageLimit ?? jokerUsageLimit, input.days);
  const allowFemaleMarketSupport = input.allowFemaleMarketSupport !== false;
  const marketSupport = person => petrolIds.has(person.id) &&
    (person.joker === true || (allowFemaleMarketSupport && person.gender === 'F' && person.marketSupport === true));
  const prior = new Map(), restCounts = new Map(), workCounts = new Map();
  for (const shift of input.previousShifts ?? []) {
    const time = Date.parse(shift.date + 'T00:00:00Z'), old = prior.get(shift.id);
    if (!old || old.time < time) prior.set(shift.id, {time, shift: shift.shift});
  }
  const annual = (p, date) => (p.annualLeave ?? []).includes(date);
  for (let d = 0; d < input.days; d++) {
    const date = dateAt(start, d), m = schedule.market[d], p = schedule.petrol[d];
    if (!m || !p || m.date !== date || p.date !== date || !m.shifts || !p.shifts ||
        !Array.isArray(m.leave) || !Array.isArray(p.leave) ||
        m.leave.length > 100 || p.leave.length > 100 ||
        m.leave.some(id => typeof id !== 'string') || p.leave.some(id => typeof id !== 'string') ||
        ['night', 'day', 'evening'].some(s => !Array.isArray(m.shifts[s]) || m.shifts[s].length > 100 || m.shifts[s].some(id => typeof id !== 'string')) ||
        ['night', 'morning', 'evening', 'early', 'late'].some(s => !Array.isArray(p.shifts[s]) || p.shifts[s].length > 100 || p.shifts[s].some(id => typeof id !== 'string'))) {
      structural(); return {valid: false, diagnostics};
    }
    const block = Math.floor(d / 7), weekStart = dateAt(start, block * 7);
    const marketLeave = new Set(m.leave), petrolLeave = new Set(p.leave);
    if (marketLeave.size !== m.leave.length || petrolLeave.size !== p.leave.length)
      add('duplicate_leave', date, 'A leave ID occurs more than once.', fix);
    for (const [ids, eligible] of [[marketLeave, marketIds], [petrolLeave, petrolIds]]) {
      for (const id of ids) {
        if (!eligible.has(id)) { add('leave_person', date, `Invalid leave person ${id}.`, fix); continue; }
        const person = people.get(id);
        if (!annual(person, date)) {
          const key = `${block}:${id}`;
          restCounts.set(key, (restCounts.get(key) ?? 0) + 1);
          const fixed = person.weeklyRest;
          if ((typeof fixed === 'number' && new Date(start + d * DAY).getUTCDay() !== fixed) ||
              (fixed && typeof fixed === 'object' && fixed[weekStart] !== undefined && fixed[weekStart] !== date))
            add('fixed_weekly_rest', date, `${id} is not off on their fixed weekly rest date.`, fix);
        }
      }
    }
    for (const person of [...permanent, ...petrol]) {
      const leave = marketIds.has(person.id) ? marketLeave : petrolLeave;
      if (annual(person, date) && !leave.has(person.id))
        add('annual_leave', date, `${person.id}'s annual leave is missing.`, fix);
    }
    const marketAbsences = permanent.filter(person => marketLeave.has(person.id) || annual(person, date)).length;
    if (marketAbsences > 2) add('market_absence_limit', date, 'More than two permanent market staff are absent.', fix, marketAbsences, 2);
    const weeklyFuel = [...petrolLeave].filter(id => petrolIds.has(id) && !annual(people.get(id), date));
    if (weeklyFuel.length > 2) add('weekly_rest_capacity', date, 'More than two petrol weekly rests occur on this date.', fix, weeklyFuel.length, 2);
    if (weeklyFuel.filter(id => people.get(id).gender === 'F').length > 1)
      add('weekly_rest_gender', date, 'Two women cannot take weekly rest on the same date.', fix);
    const assigned = new Set(), marketAssigned = new Set();
    const entries = [
      ['market', 'night', 'night', 1], ['market', 'day', 'morning', 1], ['market', 'evening', 'evening', 1],
      ['petrol', 'night', 'night', 2], ['petrol', 'morning', 'morning', 3], ['petrol', 'evening', 'evening', 3],
      ['petrol', 'early', 'intervalMorning', null], ['petrol', 'late', 'intervalEvening', null]
    ];
    for (const [location, slot, shift, required] of entries) {
      const ids = (location === 'market' ? m : p).shifts[slot];
      if (required !== null && ids.length !== required)
        add(`${location}_${slot}_coverage`, date, `${location} ${slot} requires ${required} assignments.`, fix, required, ids.length);
      if (location === 'petrol' && (slot === 'early' || slot === 'late') && ids.length > 1)
        add('interval_capacity', date, `Petrol ${slot} has capacity one.`, fix, 1, ids.length);
      let women = 0;
      for (const id of ids) {
        const person = people.get(id);
        if (!person) { add('unknown_staff', date, `Unknown staff ID ${id}.`, fix); continue; }
        if (assigned.has(id)) add('double_assignment', date, `${id} is assigned more than once.`, fix);
        assigned.add(id);
        const isMarket = location === 'market';
        if (isMarket) {
          marketAssigned.add(id);
          if (!marketIds.has(id) && !tempIds.has(id) && !(petrolIds.has(id) && marketSupport(person)))
            add('market_eligibility', date, `${id} cannot work in the market.`, fix);
          if (petrolIds.has(id) && marketSupport(person)) {
            const uses = (borrowedCounts.get(id) ?? 0) + 1;
            borrowedCounts.set(id, uses);
            if (uses > usageLimitFor(person))
              add('joker_limit', date, `${id} is used ${uses} times; the period limit is ${usageLimitFor(person)}.`, fix, usageLimitFor(person), uses);
          }
        } else if (!petrolIds.has(id)) add('petrol_eligibility', date, `${id} cannot work in petrol.`, fix);
        if (annual(person, date) || marketLeave.has(id) || petrolLeave.has(id))
          add('working_on_leave', date, `${id} is assigned on a leave date.`, fix);
        if (tempIds.has(id) && !availableOn(person, date))
          add('temporary_availability', date, `${id} is outside their temporary availability.`, fix);
        if (!ruleAllows(input.rules ?? [], id, date, shift, petrolIds))
          add('rule', date, `${id} violates an assignment rule on ${slot}.`, fix);
        const skillShift = baseShift(shift);
        const skills = isMarket && marketSupport(person) ? person.marketSkills : person.skills;
        const returnDay = isMarket && marketIds.has(id) && person.leaveReturnDayShift && skillShift !== 'night' &&
          d > 0 && schedule.market[d - 1].leave.includes(id);
        if (skills && !skills.includes(skillShift) && !returnDay) add('skills', date, `${id} lacks the skill for ${slot}.`, fix);
        if (!isMarket && person.gender === 'F') women++;
        if (!isMarket && (slot === 'early' || slot === 'late') && person.gender !== 'F')
          add('interval_gender', date, 'Only eligible women may work interval shifts.', fix);
        const old = prior.get(id), time = start + d * DAY;
        if (old) {
          if (!follows(old.time, old.shift, time, shift))
            add('rest', date, `${id} does not have a permitted transition and eight hours of rest.`, fix);
        }
        prior.set(id, {time, shift});
        const key = `${block}:${id}`;
        workCounts.set(key, (workCounts.get(key) ?? 0) + 1);
      }
      if (location === 'petrol' && women > (slot === 'night' ? 0 : slot === 'evening' ? 1 : 2))
        add('shift_gender', date, `Too many women on petrol ${slot}.`, fix);
    }
    for (const person of permanent)
      if (!marketLeave.has(person.id) && !annual(person, date) && !marketAssigned.has(person.id))
        add('permanent_market_assignment', date, `${person.id} must work in the market.`, fix);
  }
  for (let block = 0; block < Math.ceil(input.days / 7); block++) {
    const first = block * 7, end = Math.min(first + 7, input.days), date = dateAt(start, first);
    for (const person of [...permanent, ...petrol]) {
      const available = Array.from({length: end - first}, (_, i) => dateAt(start, first + i)).some(day => !annual(person, day));
      const count = restCounts.get(`${block}:${person.id}`) ?? 0;
      if (count !== (available ? 1 : 0))
        add('weekly_rest', date, `${person.id} needs one weekly rest in this block when available.`, fix, available ? 1 : 0, count);
    }
    for (const person of all) {
      const count = workCounts.get(`${block}:${person.id}`) ?? 0;
      if (count > 6) add('weekly_work_limit', date, `${person.id} exceeds six working days.`, fix, count, 6);
    }
  }
  return {valid: diagnostics.length === 0, diagnostics};
}
