import test from 'node:test';
import assert from 'node:assert/strict';
import { fromLegacyData, getStaffHistory, normalizeState, toLegacySchedule, toLegacyStaff } from '../src/model.mjs';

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
        joker: true, marketSupport: false, marketSkill: 'day', leavePreference: null, marketUsageLimit: null
    });
    assert.equal(state.marketStaff[0].skill, 'night');
    assert.equal(state.marketStaff[0].leavePreference, 2);
    assert.equal(state.marketStaff[0].leaveReturnDayShift, true);
    assert.equal(state.annualLeaves[0].staffId, 'sinan');
});

test('new schema normalizes back to legacy-compatible profile records', () => {
    const state = normalizeState({
        petrolStaff: [{ id: 'staff-1', name: 'ÖZLEM', gender: 'F', active: true,
            skill: 'day-evening', joker: true, marketSkill: 'both',
            marketSupport: true, leavePreference: 2, marketUsageLimit: 3 }],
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
    assert.equal(legacy.personeller[0].izinTercihi, 2);
    assert.equal(legacy.personeller[0].marketKullanimLimiti, 3);
    assert.equal(legacy.personeller[0].kadinMarketDestek, true);
    assert.equal(legacy.marketPersoneller[0].yetkinlik, 'ikisi_de');
});

test('female market support must be explicitly opted in and survives legacy round-trip', () => {
    const state = normalizeState({
        petrolStaff: [
            { id: 'selected', name: 'SEÇİLİ', gender: 'F', marketSupport: true },
            { id: 'not-selected', name: 'SEÇİLMEYEN', gender: 'F' }
        ]
    });
    const legacy = toLegacyStaff(state);
    const restored = fromLegacyData({ personeller: legacy.personeller });

    assert.equal(state.petrolStaff[0].marketSupport, true);
    assert.equal(state.petrolStaff[1].marketSupport, false);
    assert.equal(restored.petrolStaff[0].marketSupport, true);
    assert.equal(restored.petrolStaff[1].marketSupport, false);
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

test('legacy assigned leave days are not mistaken for fixed leave preferences', () => {
    const state = fromLegacyData({
        marketPersoneller: [{ isim: 'AYŞE', izinGunu: 3 }]
    });
    assert.equal(state.marketStaff[0].leavePreference, null);
});

test('staff profile history combines saved schedules, annual leave and legacy shift memory', () => {
    const state = normalizeState({
        petrolStaff: [{ id: 'fuel-a', name: 'AYŞE', gender: 'F' }],
        marketStaff: [{ id: 'market-a', name: 'MARKET', gender: 'M', skill: 'both' }],
        annualLeaves: [{ id: 'leave-a', staffId: 'fuel-a', start: '2026-12-08', end: '2026-12-08' }],
        schedules: [{
            startDate: '2026-12-07', weeks: 1, savedAt: 1,
            petrol: [
                { date: '2026-12-07', shifts: { night: ['fuel-a'] }, leave: [] },
                { date: '2026-12-08', shifts: { morning: [], night: [] }, leave: ['fuel-a'] }
            ],
            market: [{ date: '2026-12-09', shifts: { night: ['market-a'], day: [], evening: [] }, leave: [] }]
        }],
        history: [{ tarih: '2026-12-06', personel: 'AYŞE', vardiya: 'gece' }]
    });

    assert.deepEqual(getStaffHistory(state, state.petrolStaff[0]), [
        { date: '2026-12-08', service: 'Benzinlik', shift: '—', kind: 'Yıllık izin', period: '2026-12-07' },
        { date: '2026-12-07', service: 'Benzinlik', shift: '00:00–08:00', kind: 'Vardiya', period: '2026-12-07' },
        { date: '2026-12-06', service: 'Benzinlik', shift: '00:00–08:00', kind: 'Geçmiş kayıt', period: 'Önceki dönem' }
    ]);
});

test('staff profile history does not duplicate shifts present in schedules and legacy memory', () => {
    const state = normalizeState({
        petrolStaff: [{ id: 'fuel-a', name: 'AYŞE', gender: 'F' }],
        schedules: [{
            startDate: '2026-12-07', weeks: 1,
            petrol: [{ date: '2026-12-07', shifts: { night: ['fuel-a'] }, leave: [] }],
            market: []
        }],
        history: [{ tarih: '2026-12-07', personel: 'AYŞE', vardiya: 'gece' }]
    });

    assert.equal(getStaffHistory(state, state.petrolStaff[0]).length, 1);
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
