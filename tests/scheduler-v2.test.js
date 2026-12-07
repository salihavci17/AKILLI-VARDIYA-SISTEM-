const test = require('node:test');
const assert = require('node:assert/strict');

const engine = import('../src/scheduler.mjs');
const people = (prefix, count, make = () => ({})) =>
  Array.from({length: count}, (_, i) => ({id: `${prefix}${String(i).padStart(2, '0')}`, ...make(i)}));
const input = () => ({
  startDate: '2026-11-16', days: 7,
  market: {permanent: people('M', 3), temporary: people('T', 3)},
  petrol: {staff: people('P', 13, i => ({gender: i < 4 ? 'F' : 'M', marketSupport: i < 4}))}
});

function assertValidPlan(x, days) {
  const {market, petrol} = days;
  days = market.map((m, i) => {
    const p = petrol[i];
    const marketAnnual = m.leave.filter(id => x.market.permanent.find(person => person.id === id)?.annualLeave?.includes(m.date));
    const petrolAnnual = p.leave.filter(id => x.petrol.staff.find(person => person.id === id)?.annualLeave?.includes(p.date));
    return {date: m.date,
      market: {night: m.shifts.night[0], morning: m.shifts.day[0], evening: m.shifts.evening[0], weeklyRest: m.leave.filter(id => !marketAnnual.includes(id)), annualLeave: marketAnnual},
      petrol: {night: p.shifts.night, morning: p.shifts.morning, evening: p.shifts.evening, weeklyRest: p.leave.filter(id => !petrolAnnual.includes(id)), annualLeave: petrolAnnual}};
  });
  const all = [...x.market.permanent, ...(x.market.temporary || []), ...x.petrol.staff];
  const byId = new Map(all.map(p => [p.id, p]));
  const last = new Map((x.previousShifts || []).map(s => [s.id, s]));
  const starts = {night: 0, morning: 8, evening: 16, intervalMorning: 7, intervalEvening: 15};
  const ends = {night: 8, morning: 16, evening: 24, intervalMorning: 15, intervalEvening: 23};
  const borrowed = new Map();
  const jokerUsageLimit = x.jokerUsageLimit ?? 1;
  for (const [i, day] of days.entries()) {
    const assigned = new Set();
    for (const location of ['market', 'petrol']) {
      const dept = day[location];
      const weekly = dept.weeklyRest;
      assert.equal(new Set(weekly).size, weekly.length);
      assert.ok(weekly.length <= 2);
      if (location === 'market') assert.ok(weekly.length + dept.annualLeave.length <= 2);
      else assert.ok(weekly.filter(id => byId.get(id).gender === 'F').length <= 1);
      for (const shift of ['night', 'morning', 'evening']) {
        const ids = location === 'market' ? [dept[shift]] : dept[shift];
        assert.equal(ids.length, location === 'market' ? 1 : shift === 'night' ? 2 : 3);
        const women = ids.filter(id => byId.get(id)?.gender === 'F').length;
        if (location === 'petrol') assert.ok(women <= (shift === 'night' ? 0 : shift === 'evening' ? 1 : 2));
        for (const id of ids) {
          assert.ok(byId.has(id));
          assert.ok(!assigned.has(id), `${id} assigned twice on ${day.date}`);
          assigned.add(id);
          const p = byId.get(id);
          assert.ok(!(p.annualLeave || []).includes(day.date));
          assert.ok(!weekly.includes(id));
          const marketSupport = x.petrol.staff.includes(p) &&
            (p.joker || (x.allowFemaleMarketSupport !== false && p.gender === 'F' && p.marketSupport));
          const skills = location === 'market' && marketSupport ? p.marketSkills : p.skills;
          assert.ok(!skills || skills.includes(shift));
          if (location === 'market' && x.petrol.staff.includes(p)) {
            assert.ok(marketSupport, `${id} is not eligible for market support`);
            const uses = (borrowed.get(id) || 0) + 1;
            borrowed.set(id, uses);
            assert.ok(uses <= jokerUsageLimit, `${id} exceeded the period support limit`);
          }
          const prior = last.get(id);
          if (prior) {
            const delta = (Date.parse(day.date) - Date.parse(prior.date)) / 3600000;
            assert.ok(delta + starts[shift] - ends[prior.shift] >= 8);
            assert.ok(!(delta === 24 && prior.shift === 'evening' && shift === 'morning'));
          }
          last.set(id, {date: day.date, shift});
        }
      }
    }
    for (const p of x.market.permanent) {
      if (!day.market.weeklyRest.includes(p.id) && !day.market.annualLeave.includes(p.id))
        assert.ok(assigned.has(p.id), `${p.id} must work in the market`);
    }
    if (i % 7 === 6 || i === days.length - 1) {
      const block = days.slice(i - (i % 7), i + 1);
      for (const p of [...x.market.permanent, ...x.petrol.staff]) {
        const available = block.some(d => !(p.annualLeave || []).includes(d.date));
        const rest = block.flatMap(d => p.id.startsWith('M') ? d.market.weeklyRest : d.petrol.weeklyRest).filter(id => id === p.id);
        assert.equal(rest.length, available ? 1 : 0, p.id);
      }
      for (const p of all) {
        const count = block.filter(d => [...Object.values(d.market).slice(0, 3), ...d.petrol.night, ...d.petrol.morning, ...d.petrol.evening].includes(p.id)).length;
        assert.ok(count <= 6, p.id);
      }
    }
  }
}

test('complete plan respects coverage, leave, skills, rest, history and both-week constraints', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.days = 14;
  x.previousShifts = [{id: 'P04', date: '2026-11-15', shift: 'evening'}];
  x.petrol.staff[1].annualLeave = ['2026-11-17'];
  x.market.permanent[2].annualLeave = ['2026-11-20'];
  x.market.permanent[0].weeklyRest = 1;
  x.petrol.staff[4].skills = ['night', 'evening'];
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.schedule.market.length, 14);
  assert.equal(result.schedule.weeks.length, 2);
  assertValidPlan(x, result.schedule);
  assert.deepEqual(validateJointSchedule(x, result.schedule), {valid: true, diagnostics: []});
  assert.ok(result.schedule.market[0].leave.includes('M00'));
  assert.ok(!result.schedule.petrol[0].shifts.morning.includes('P04'));
});

test('two fixed market absences use distinct Jokers and never reuse them later', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.market.permanent[0].weeklyRest = 1;
  x.market.permanent[1].weeklyRest = 1;
  x.market.permanent[2].weeklyRest = 3;
  for (const p of x.petrol.staff.slice(4, 8)) { p.joker = true; p.marketSkills = ['night', 'morning', 'evening']; }
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assertValidPlan(x, result.schedule);
  const marketIds = ['night', 'day', 'evening'].flatMap(s => result.schedule.market[0].shifts[s]);
  assert.equal(marketIds.filter(id => id.startsWith('P')).length, 2);
  assert.equal(new Set(marketIds).size, 3);
});

test('soft preferences never prevent a feasible plan', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  for (const p of x.petrol.staff) p.preference = 'active';
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assertValidPlan(x, result.schedule);
});

test('market shortage is actionable in Turkish and never returns a partial schedule', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.allowFemaleMarketSupport = false;
  x.petrol.staff.slice(4, 6).forEach(p => { p.joker = true; });
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, false);
  assert.equal(result.schedule, undefined);
  assert.equal(result.diagnostics[0].constraint, 'market_loan_capacity');
  assert.equal(result.diagnostics[0].needed, 3);
  assert.equal(result.diagnostics[0].available, 2);
  assert.match(result.diagnostics[0].message, /3 yedek vardiya.*kapasitesi 2.*1 vardiya eksik/);
  assert.match(result.diagnostics[0].suggestions[0], /dönemlik kullanım sınırını artırın/);
  assert.match(result.diagnostics[0].suggestions[1], /Kadın benzinlik personelini.*seçeneğini açın/);
});

test('female petrol staff can cover an additional market vacancy after marked Jokers', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; });
  x.petrol.staff.slice(4, 6).forEach(p => {
    p.joker = true;
    p.marketSkills = ['night', 'morning', 'evening'];
  });
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(validateJointSchedule(x, result.schedule).valid, true);
  assertValidPlan(x, result.schedule);
  const supportIds = ['night', 'day', 'evening'].flatMap(shift =>
    result.schedule.market.map(day => day.shifts[shift][0]))
    .filter(id => x.petrol.staff.some(person => person.id === id));
  assert.equal(supportIds.length, 3);
  assert.ok(supportIds.some(id => {
    const person = x.petrol.staff.find(entry => entry.id === id);
    return person.gender === 'F' && !person.joker;
  }));
  assert.ok(validateJointSchedule({...x, allowFemaleMarketSupport: false}, result.schedule)
    .diagnostics.some(diagnostic => diagnostic.constraint === 'market_eligibility'));
});

test('female petrol staff are not assigned to market unless individually selected', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.petrol.staff.forEach(person => { person.marketSupport = false; });

  const result = await generateJointSchedule(x);
  assert.equal(result.ok, false);
  assert.equal(result.schedule, undefined);
  assert.equal(result.diagnostics[0].constraint, 'market_loan_capacity');
  assert.equal(result.diagnostics[0].available, 0);
});

test('configured Joker usage limit allows two marked Jokers to cover three market leaves', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.allowFemaleMarketSupport = false;
  x.jokerUsageLimit = 2;
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; });
  x.petrol.staff.slice(4, 6).forEach(p => {
    p.joker = true;
    p.marketSkills = ['night', 'morning', 'evening'];
  });
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(validateJointSchedule(x, result.schedule).valid, true);
  assertValidPlan(x, result.schedule);
  const uses = new Map();
  for (const day of result.schedule.market) {
    for (const shift of ['night', 'day', 'evening']) {
      const id = day.shifts[shift][0];
      if (x.petrol.staff.find(person => person.id === id)?.joker)
        uses.set(id, (uses.get(id) || 0) + 1);
    }
  }
  assert.equal([...uses.values()].reduce((sum, count) => sum + count, 0), 3);
  assert.ok([...uses.values()].some(count => count === 2));
  assert.ok([...uses.values()].every(count => count <= 2));
  assert.ok(validateJointSchedule({...x, jokerUsageLimit: 1}, result.schedule)
    .diagnostics.some(diagnostic => diagnostic.constraint === 'joker_limit'));
});

test('individual market support limits override the global setting', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.allowFemaleMarketSupport = false;
  x.jokerUsageLimit = 3;
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; });
  const [first, second] = x.petrol.staff.slice(4, 6);
  for (const person of [first, second]) {
    person.joker = true;
    person.marketSkills = ['night', 'morning', 'evening'];
  }
  first.marketUsageLimit = 1;
  second.marketUsageLimit = 2;

  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(validateJointSchedule(x, result.schedule).valid, true);
  const uses = new Map();
  for (const day of result.schedule.market) {
    for (const shift of ['night', 'day', 'evening']) {
      const id = day.shifts[shift][0];
      if (id === first.id || id === second.id) uses.set(id, (uses.get(id) || 0) + 1);
    }
  }
  assert.equal(uses.get(first.id), 1);
  assert.equal(uses.get(second.id), 2);
  assert.ok(validateJointSchedule({...x, petrol: { staff: x.petrol.staff.map(person =>
    person.id === second.id ? {...person, marketUsageLimit: 1} : person) }}, result.schedule)
    .diagnostics.some(diagnostic => diagnostic.constraint === 'joker_limit'));
});

test('temporary availability and limited-use Jokers can jointly meet preflight demand', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; });
  x.market.temporary = [{id: 'T', availableDates: ['2026-11-16', '2026-11-17']}];
  x.petrol.staff[4].joker = true;
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(validateJointSchedule(x, result.schedule).valid, true);
  assertValidPlan(x, result.schedule);
});

test('night-only market staff may work day only immediately after leave when enabled', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.permanent[0].skills = ['night'];
  x.market.permanent[0].leaveReturnDayShift = true;
  x.market.permanent[0].weeklyRest = 1;
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const changed = structuredClone(result.schedule);
  const after = changed.market[1];
  const from = Object.keys(after.shifts).find(key => after.shifts[key][0] === 'M00');
  const to = from === 'day' ? 'evening' : 'day';
  [after.shifts[from], after.shifts[to]] = [after.shifts[to], after.shifts[from]];
  assert.ok(!validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'skills' && d.date === after.date && d.message.includes('M00')));
  x.market.permanent[0].leaveReturnDayShift = false;
  assert.ok(validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'skills' && d.date === after.date && d.message.includes('M00')));
});

test('diagnoses hard coverage failure instead of publishing incomplete shifts', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  x.petrol.staff = [];
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i < 2 ? 1 : 2; });

  test('preflights insufficient market substitute capacity instead of exhausting search', async () => {
    const {generateJointSchedule} = await engine;
    const x = input();
    x.market.temporary = [];
    x.allowFemaleMarketSupport = false;
    x.petrol.staff.forEach(p => { p.joker = false; });
    x.petrol.staff[0].joker = true;
    x.petrol.staff[0].marketSkills = ['night', 'morning', 'evening'];
    const result = await generateJointSchedule(x);
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0].constraint, 'market_loan_capacity');
    assert.equal(result.diagnostics[0].needed, 3);
    assert.equal(result.diagnostics[0].available, 1);
  });
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, false);
  assert.match(result.diagnostics[0].constraint, /petrol_.*_coverage/);
  assert.equal(result.diagnostics[0].needed, 2);
  assert.equal(result.diagnostics[0].available, 0);
  assert.equal(result.diagnostics[0].date, '2026-11-16');
  assert.ok(result.diagnostics[0].suggestions.length);
  assert.equal(result.schedule, undefined);
});

test('budgets, progress and cooperative cancellation return distinct failures', async () => {
  const {generateJointSchedule} = await engine;
  const x = input();
  x.limits = {maxNodes: 1};
  assert.equal((await generateJointSchedule(x)).diagnostics[0].constraint, 'node_budget');
  let cancelled = false;
  let called = 0;
  x.limits = {maxNodes: 10000};
  const options = {shouldCancel: () => cancelled, onProgress: progress => { called++; assert.ok(progress.nodes > 0); cancelled = true; }};
  assert.equal((await generateJointSchedule(x, options)).diagnostics[0].constraint, 'cancelled');
  assert.equal(called, 1);
});

test('worker can receive a cancellation message while the search is running', {timeout: 10000}, async () => {
  const {Worker} = require('node:worker_threads');
  const {pathToFileURL} = require('node:url');
  const path = require('node:path');
  const x = input();
  x.petrol.staff.forEach(p => { p.gender = 'F'; });
  const moduleUrl = pathToFileURL(path.join(__dirname, '../src/scheduler.mjs')).href;
  const worker = new Worker(`
    const {parentPort, workerData} = require('node:worker_threads');
    let cancelled = false;
    parentPort.on('message', () => { cancelled = true; });
    (async () => {
      const {generateJointSchedule} = await import(workerData.moduleUrl);
      const result = await generateJointSchedule(workerData.input, {
        onProgress: p => parentPort.postMessage({progress: p}),
        shouldCancel: () => cancelled
      });
      parentPort.postMessage({result});
    })().catch(error => parentPort.postMessage({error: error.message}));
  `, {eval: true, workerData: {moduleUrl, input: x}});
  try {
    let progress = false;
    const result = await new Promise((resolve, reject) => {
      worker.on('error', reject);
      worker.on('message', message => {
        if (message.error) reject(new Error(message.error));
        if (message.progress && !progress) { progress = true; worker.postMessage('cancel'); }
        if (message.result) resolve(message.result);
      });
    });
    assert.equal(progress, true);
    assert.equal(result.diagnostics[0].constraint, 'cancelled');
  } finally {
    await worker.terminate();
  }
});

test('rejects invalid requests without attempting a search', async () => {
  const {generateJointSchedule, validateScheduleInput} = await engine;
  const x = input();
  x.petrol.staff[0].id = x.market.permanent[0].id;
  assert.ok(validateScheduleInput(x).some(e => /Duplicate/.test(e.message)));
  assert.equal((await generateJointSchedule(x)).diagnostics[0].constraint, 'input');
  assert.equal((await generateJointSchedule({...input(), startDate: '2026-02-30'})).diagnostics[0].constraint, 'input');
  assert.ok(validateScheduleInput({...input(), jokerUsageLimit: 0}).some(e => /jokerUsageLimit/.test(e.message)));
  assert.ok(validateScheduleInput({...input(), allowFemaleMarketSupport: 'yes'}).some(e => /allowFemaleMarketSupport/.test(e.message)));
});

test('validator catches manual edits without mutating the schedule', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true);
  const schedule = structuredClone(result.schedule);
  schedule.petrol[0].shifts.night[0] = schedule.market[0].shifts.night[0];
  schedule.market[1].shifts.day = [];
  schedule.petrol[2].leave.push(schedule.petrol[2].shifts.evening[0]);
  const before = JSON.stringify(schedule);
  const validation = validateJointSchedule(x, schedule);
  assert.equal(validation.valid, false);
  assert.ok(validation.diagnostics.some(d => d.constraint === 'double_assignment'));
  assert.ok(validation.diagnostics.some(d => d.constraint === 'market_day_coverage'));
  assert.ok(validation.diagnostics.some(d => d.constraint === 'working_on_leave'));
  assert.equal(JSON.stringify(schedule), before);
});

test('validator checks Joker reuse and optional interval shift eligibility', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.petrol.staff[4].joker = true;
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true);
  const schedule = structuredClone(result.schedule);
  schedule.market[0].shifts.night = ['P04'];
  schedule.market[1].shifts.night = ['P04'];
  schedule.petrol[2].shifts.early.push('P05');
  const validation = validateJointSchedule(x, schedule);
  assert.equal(validation.valid, false);
  assert.ok(validation.diagnostics.some(d => d.constraint === 'joker_limit'));
  assert.ok(validation.diagnostics.some(d => d.constraint === 'interval_gender'));
});

test('search backtracks a Joker choice to reserve the only skilled worker for a later day', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.allowFemaleMarketSupport = false;
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; p.skills = [['night'], ['morning'], ['evening']][i]; });
  const jokers = x.petrol.staff.slice(4, 7);
  jokers.forEach((p, i) => { p.joker = true; p.marketSkills = [['night', 'morning'], ['night'], ['morning', 'evening']][i]; });
  const result = await generateJointSchedule(x, {onProgress() {}});
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.schedule.market[0].shifts.night[0], jokers[1].id);
  assert.equal(result.schedule.market[1].shifts.day[0], jokers[0].id);
  assert.equal(result.schedule.market[2].shifts.evening[0], jokers[2].id);
  assert.equal(validateJointSchedule(x, result.schedule).valid, true);
});

test('personal rules and legacy codes are enforced in generated assignments and validation', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.petrol.staff = people('P', 14, i => ({gender: i < 7 ? 'F' : 'M'}));
  x.rules = [
    {scope: 'staff', staffId: 'P07', rule: 'sadece_gece'},
    {scope: 'staff', staffId: 'P08', rule: 'no-weekend-night'},
    {scope: 'staff', staffId: 'P09', rule: 'no-monday'},
    {scope: 'staff', staffId: 'P00', rule: 'morning'},
    {scope: 'staff', staffId: 'P10', rule: 'evening'},
    {scope: 'staff', staffId: 'P11', rule: 'no-night'}
  ];
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(validateJointSchedule(x, result.schedule), {valid: true, diagnostics: []});
  for (const day of result.schedule.petrol) {
    const shifts = day.shifts;
    for (const [shift, ids] of Object.entries(shifts)) {
      if (ids.includes('P07')) assert.equal(shift, 'night');
      if (ids.includes('P00')) assert.ok(['morning', 'early'].includes(shift));
      if (ids.includes('P10')) assert.ok(['evening', 'late'].includes(shift));
      if (day.date === '2026-11-16') assert.ok(!ids.includes('P09'));
      if (shift === 'night') {
        assert.ok(!ids.includes('P11'));
        if (['2026-11-21', '2026-11-22'].includes(day.date)) assert.ok(!ids.includes('P08'));
      }
    }
  }
  const changed = structuredClone(result.schedule);
  changed.petrol[0].shifts.evening[0] = 'P00';
  assert.ok(validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'rule'));
  assert.equal((await generateJointSchedule({...x, rules: [{scope: 'all', rule: 'unknown'}]})).diagnostics[0].constraint, 'input');
});

test('global rules apply to the petrol roster, including Joker work in market', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.petrol.staff[4].joker = true;
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true);
  const changed = structuredClone(result.schedule);
  changed.market[5].shifts.night = ['P04'];
  const global = {...x, rules: [{scope: 'all', rule: 'haftasonu_gece_yasak'}]};
  const diagnostics = validateJointSchedule(global, changed).diagnostics;
  assert.ok(diagnostics.some(d => d.constraint === 'rule' && d.date === '2026-11-21' && d.message.includes('P04')));
  const limited = await generateJointSchedule({...global, limits: {maxNodes: 500}});
  assert.equal(limited.ok, false);
});

test('temporary market availability is inclusive and respected by solver and validator', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.allowFemaleMarketSupport = false;
  x.market.permanent.forEach((p, i) => { p.weeklyRest = i + 1; });
  x.market.temporary = [
    {id: 'T00', from: '2026-11-16', to: '2026-11-16'},
    {id: 'T01', availableDates: ['2026-11-17']},
    {id: 'T02', from: '2026-11-18', to: '2026-11-18', availableDates: ['2026-11-18']}
  ];
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(validateJointSchedule(x, result.schedule), {valid: true, diagnostics: []});
  for (let d = 0; d < 3; d++) {
    assert.ok(Object.values(result.schedule.market[d].shifts).flat().includes(`T0${d}`));
  }
  const changed = structuredClone(result.schedule);
  const slot = Object.keys(changed.market[1].shifts).find(key => changed.market[1].shifts[key].includes('T01'));
  changed.market[1].shifts[slot] = ['T00'];
  assert.ok(validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'temporary_availability'));
  const impossible = structuredClone(x);
  impossible.market.temporary[1].availableDates = [];
  impossible.limits = {maxNodes: 500};
  assert.equal((await generateJointSchedule(impossible)).ok, false);
});

test('optional intervals use eligible women without changing base coverage or future rest', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.petrol.staff = people('P', 14, i => ({gender: i < 7 ? 'F' : 'M'}));
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(validateJointSchedule(x, result.schedule), {valid: true, diagnostics: []});
  assert.ok(result.schedule.petrol.some(day => day.shifts.early.length));
  assert.ok(result.schedule.petrol.some(day => day.shifts.late.length));
  for (const day of result.schedule.petrol) {
    assert.deepEqual(['night', 'morning', 'evening'].map(s => day.shifts[s].length), [2, 3, 3]);
    assert.ok(day.shifts.early.length <= 1 && day.shifts.late.length <= 1);
    for (const id of [...day.shifts.early, ...day.shifts.late]) assert.equal(x.petrol.staff.find(p => p.id === id).gender, 'F');
    assert.equal(new Set(Object.values(day.shifts).flat()).size, Object.values(day.shifts).flat().length);
  }
  const changed = structuredClone(result.schedule);
  changed.petrol[0].shifts.morning.push('P13');
  assert.ok(validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'petrol_morning_coverage'));
});

test('validator checks cross-department rest at the boundary and inside the plan', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.market.permanent.forEach((p, i) => {
    p.weeklyRest = [1, 2, 3][i];
    p.skills = [['night'], ['morning'], ['evening']][i];
  });
  for (const p of x.petrol.staff.slice(4, 8)) p.joker = true;
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const mondayJoker = result.schedule.market[0].shifts.night[0];
  const boundary = {...x, previousShifts: [{id: mondayJoker, date: '2026-11-15', shift: 'evening'}]};
  assert.ok(validateJointSchedule(boundary, result.schedule).diagnostics.some(d => d.constraint === 'rest' && d.date === '2026-11-16'));
  const changed = structuredClone(result.schedule);
  const tuesdayJoker = changed.market[1].shifts.day[0];
  for (const ids of Object.values(changed.petrol[0].shifts)) {
    const index = ids.indexOf(tuesdayJoker);
    if (index >= 0) ids.splice(index, 1);
  }
  changed.petrol[0].shifts.evening.push(tuesdayJoker);
  assert.ok(validateJointSchedule(x, changed).diagnostics.some(d => d.constraint === 'rest' && d.date === '2026-11-17'));
});

test('solver excludes a Joker from market when their prior petrol shift prevents rest', async () => {
  const {generateJointSchedule, validateJointSchedule} = await engine;
  const x = input();
  x.market.temporary = [];
  x.market.permanent.forEach((p, i) => {
    p.weeklyRest = i + 1;
    p.skills = [['night'], ['morning'], ['evening']][i];
  });
  for (const p of x.petrol.staff.slice(4, 8)) p.joker = true;
  x.petrol.staff[4].marketSkills = ['night'];
  x.previousShifts = [{id: 'P04', date: '2026-11-15', shift: 'evening'}];
  const result = await generateJointSchedule(x);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.notEqual(result.schedule.market[0].shifts.night[0], 'P04');
  assert.deepEqual(validateJointSchedule(x, result.schedule), {valid: true, diagnostics: []});
});
