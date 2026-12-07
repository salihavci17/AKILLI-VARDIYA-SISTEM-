import test from 'node:test';
import assert from 'node:assert/strict';
import { fromLegacyData, normalizeState, toLegacySchedule, toLegacyStaff, updateStaffGroup } from '../src/model.mjs';

test('legacy petrol and market profiles migrate without losing Joker or leave preferences', () => {
    const state = fromLegacyData({
        personeller: [{
            isim: 'SİNAN', cinsiyet: 'E', aktif: false, yetkinlik: 'hepsi',
            marketGorevli: true, marketYetkinlik: 'sadece_gunduz'
        }],
        marketPersoneller: [{
            isim: 'HAŞİM', cinsiyet: 'E', yetkinlik: 'sadece_gece',
            izinTercihi: 2, izinDonusuGunduz: true
        }],
        izinler: [{ personel: 'SİNAN', baslangic: '2026-12-01', bitis: '2026-12-03' }]
    });

    assert.deepEqual(state.petrolStaff[0], {
        id: 'sinan', name: 'SİNAN', gender: 'M', active: false, skill: 'all',
        joker: true, marketSkill: 'day'
    });
    assert.equal(state.marketStaff[0].skill, 'night');
    assert.equal(state.marketStaff[0].leavePreference, 2);
    assert.equal(state.marketStaff[0].leaveReturnDayShift, true);
    assert.equal(state.annualLeaves[0].staffId, 'sinan');
});

test('new schema normalizes back to legacy-compatible profile records', () => {
    const state = normalizeState({
        petrolStaff: [{ id: 'staff-1', name: 'ÖZLEM', gender: 'F', active: true,
            skill: 'day-evening', joker: true, marketSkill: 'both' }],
        jokerUsageLimit: 3,
        allowFemaleMarketSupport: false,
        marketStaff: [{ id: 'market-1', name: 'ONUR', gender: 'M', skill: 'both',
            leavePreference: null, temporary: false }]
    });
    const legacy = toLegacyStaff(state);
    assert.equal(state.jokerUsageLimit, 3);
    assert.equal(state.allowFemaleMarketSupport, false);
    assert.equal(legacy.jokerUsageLimit, 3);
    assert.equal(legacy.allowFemaleMarketSupport, false);
    assert.equal(legacy.personeller[0].marketGorevli, true);
    assert.equal(legacy.personeller[0].yetkinlik, 'sabah_aksam');
    assert.equal(legacy.marketPersoneller[0].yetkinlik, 'ikisi_de');
});

test('Joker settings default safely and round-trip through legacy cloud payloads', () => {
    const defaults = normalizeState({ jokerUsageLimit: 0, allowFemaleMarketSupport: 'false' });
    assert.equal(defaults.jokerUsageLimit, 1);
    assert.equal(defaults.allowFemaleMarketSupport, true);

    const state = fromLegacyData({ jokerUsageLimit: 4, allowFemaleMarketSupport: false });
    assert.equal(state.jokerUsageLimit, 4);
    assert.equal(state.allowFemaleMarketSupport, false);
    const legacy = toLegacyStaff(state);
    assert.equal(legacy.jokerUsageLimit, 4);
    assert.equal(legacy.allowFemaleMarketSupport, false);
});

test('bulk staff updates target the requested group and preserve unrelated fields', () => {
    const state = normalizeState({
        petrolStaff: [
            { id: 'fuel-a', name: 'FUEL A', gender: 'M', active: true, skill: 'all', joker: false, marketSkill: 'both' },
            { id: 'fuel-b', name: 'FUEL B', gender: 'F', active: false, skill: 'night', joker: true, marketSkill: 'night' }
        ],
        marketStaff: [
            { id: 'market-a', name: 'MARKET A', gender: 'M', active: true, skill: 'both' },
            { id: 'temp', name: 'TEMP', gender: 'F', active: true, skill: 'day', temporary: true }
        ]
    });

    assert.equal(updateStaffGroup(state, 'all', 'active', 'false'), 4);
    assert.ok([...state.petrolStaff, ...state.marketStaff].every(person => !person.active));
    assert.equal(updateStaffGroup(state, 'all', 'marketSkill', 'night'), 4);
    assert.ok(state.petrolStaff.every(person => person.marketSkill === 'night'));
    assert.ok(state.marketStaff.every(person => person.skill === 'night'));
    assert.equal(updateStaffGroup(state, 'market', 'leavePreference', '2'), 1);
    assert.equal(state.marketStaff[0].leavePreference, 2);
    assert.equal(state.marketStaff[1].leavePreference, null);
    assert.equal(state.petrolStaff[0].joker, false);
    assert.equal(state.marketStaff[0].gender, 'M');
    assert.throws(() => updateStaffGroup(state, 'all', 'joker', 'true'), /Unsupported/);
    assert.throws(() => updateStaffGroup(state, 'petrol', 'active', 'maybe'), /Invalid/);
});

test('legacy assigned leave days are not mistaken for fixed leave preferences', () => {
    const state = fromLegacyData({
        marketPersoneller: [{ isim: 'AYŞE', izinGunu: 3 }]
    });
    assert.equal(state.marketStaff[0].leavePreference, null);
});

test('normalized schedules retain week boundaries and expose a numeric week count', () => {
    const state = normalizeState({
        schedules: [{
            startDate: '2026-12-07',
            weeks: [{ startDate: '2026-12-07', endDate: '2026-12-13' }],
            petrol: [], market: []
        }]
    });
    assert.equal(state.schedules[0].weeks, 1);
    assert.deepEqual(state.schedules[0].weekBoundaries,
        [{ startDate: '2026-12-07', endDate: '2026-12-13' }]);
});

test('legacy market schedule serialization uses a Joker profile market skill', () => {
    const state = normalizeState({
        petrolStaff: [{ id: 'joker', name: 'JOKER', gender: 'M', skill: 'all',
            marketSkill: 'night', joker: true }],
        marketStaff: [
            { id: 'market-a', name: 'A', skill: 'both' },
            { id: 'market-b', name: 'B', skill: 'both' }
        ]
    });
    const legacy = toLegacySchedule({
        market: [{ date: '2026-12-07', shifts: {
            night: ['joker'], day: ['market-a'], evening: ['market-b']
        }, leave: [] }],
        petrol: []
    }, state);
    assert.equal(legacy.market[0].gece8[0].yetkinlik, 'sadece_gece');
    assert.equal(legacy.market[0].gece8[0].joker, true);
});
