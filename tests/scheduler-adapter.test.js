import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState } from '../src/model.mjs';
import { buildSchedulerInput, toEngineSchedule, toStoredSchedule } from '../src/scheduler-adapter.mjs';

test('scheduler adapter maps staff, leave, fixed rests, skills and prior joint assignments', () => {
    const state = normalizeState({
        petrolStaff: [
            { id: 'joker', name: 'JOKER', gender: 'M', active: false, skill: 'all', joker: true, marketSkill: 'day' },
            { id: 'support', name: 'SUPPORT', gender: 'F', marketSupport: true, marketSkill: 'night' },
            ...Array.from({ length: 7 }, (_, index) => ({
                id: `fuel-${index}`, name: `Fuel ${index}`, gender: 'M', skill: 'day-evening',
                ...(index === 0 ? { leavePreference: 3, marketUsageLimit: 2 } : {})
            }))
        ],
        marketStaff: [
            { id: 'market-a', name: 'A', skill: 'both', leavePreference: 1 },
            { id: 'market-b', name: 'B', skill: 'night', leavePreference: null, leaveReturnDayShift: true },
            { id: 'market-c', name: 'C', skill: 'day', leavePreference: null },
            { id: 'temp', name: 'TEMP', skill: 'both', temporary: true, from: '2026-12-10', to: '2026-12-12' }
        ],
        annualLeaves: [
            { staffId: 'fuel-0', start: '2026-12-14', end: '2026-12-15' },
            { staffId: 'temp', start: '2026-12-14', end: '2026-12-14' }
        ],
        petrolRules: [{ id: 'r', scope: 'staff', staffId: 'fuel-0', rule: 'no-night' }],
        schedules: [{
            startDate: '2026-12-06', weeks: 1, savedAt: 1,
            market: [{ date: '2026-12-12', shifts: { night: ['market-a'], day: ['market-b'], evening: ['market-c'] } }],
            petrol: [{ date: '2026-12-12', shifts: { night: ['joker'], morning: [], evening: [] } }]
        }],
        history: [{ tarih: '2026-12-11', personel: 'Fuel 1', vardiya: 'araSabah' }]
    });

    const input = buildSchedulerInput(state, '2026-12-13', 1);
    assert.equal(input.days, 7);
    assert.equal(input.jokerUsageLimit, 1);
    assert.equal(input.allowFemaleMarketSupport, true);
    assert.deepEqual(input.market.permanent[0].weeklyRest, 1);
    assert.deepEqual(input.market.permanent[0].skills, ['night', 'morning', 'evening']);
    assert.equal(input.market.permanent[1].leaveReturnDayShift, true);
    assert.deepEqual(input.market.temporary[0].annualLeave.slice(0, 3), ['2026-12-13', '2026-12-14', '2026-12-15']);
    assert.ok(input.market.temporary[0].annualLeave.includes('2026-12-13'));
    assert.equal(new Set(input.market.temporary[0].annualLeave).size, input.market.temporary[0].annualLeave.length);
    assert.ok(input.petrol.staff.find((person) => person.id === 'joker').marketSkills.includes('evening'));
    assert.equal(input.petrol.staff.find((person) => person.id === 'support').marketSupport, true);
    assert.equal(input.petrol.staff.find((person) => person.id === 'fuel-0').weeklyRest, 3);
    assert.equal(input.petrol.staff.find((person) => person.id === 'fuel-0').marketUsageLimit, 2);
    assert.equal(input.petrol.staff.find((person) => person.id === 'joker').preference, 'passive');
    assert.deepEqual(input.petrol.staff.find((person) => person.id === 'fuel-0').annualLeave,
        ['2026-12-14', '2026-12-15']);
    assert.deepEqual(input.previousShifts, [
        { id: 'fuel-1', date: '2026-12-11', shift: 'intervalMorning' },
        { id: 'joker', date: '2026-12-12', shift: 'night' },
        { id: 'market-a', date: '2026-12-12', shift: 'night' },
        { id: 'market-b', date: '2026-12-12', shift: 'morning' },
        { id: 'market-c', date: '2026-12-12', shift: 'evening' }
    ]);
    assert.deepEqual(input.rules, [{ staffId: 'fuel-0', rule: 'no-night' }]);
    assert.deepEqual(buildSchedulerInput(state, '2026-12-13', 1, false).previousShifts, []);
});

test('schedule adapter preserves week boundaries for validation and count for storage', () => {
    const schedule = {
        startDate: '2026-12-07',
        weeks: [{ startDate: '2026-12-07', endDate: '2026-12-13' }],
        petrol: [], market: []
    };
    const stored = toStoredSchedule(schedule, false);
    assert.equal(stored.weeks, 1);
    assert.equal(stored.useHistory, false);
    assert.deepEqual(toEngineSchedule(stored).weeks, schedule.weeks);
    assert.deepEqual(toEngineSchedule({ ...stored, weekBoundaries: [] }).weeks, schedule.weeks);
});
