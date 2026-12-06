import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../src/storage.mjs';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
        key: (index) => [...values.keys()][index] ?? null,
        get length() { return values.size; },
        values
    };
}

test('storage imports existing local data and schedule periods into v2 state', async () => {
    const storage = memoryStorage({
        guzelel_personeller: JSON.stringify([{ isim: 'SİNAN', cinsiyet: 'E', marketGorevli: true }]),
        guzelel_market_personeller: JSON.stringify([{ isim: 'HAŞİM', cinsiyet: 'E', izinTercihi: 2 }]),
        'guzelel_takvim_2026-12-07_14': JSON.stringify([{ tarih: '2026-12-07', gece: ['SİNAN'] }]),
        'guzelel_market_takvim_2026-12-07_2': JSON.stringify([{ tarih: '2026-12-07', gece8: [{ isim: 'HAŞİM' }] }])
    });
    const store = createStorage({ storage, cloudFactory: async () => null });
    const { state, migrated, cloudAvailable } = await store.load();
    assert.equal(migrated, true);
    assert.equal(cloudAvailable, false);
    assert.equal(state.petrolStaff[0].joker, true);
    assert.equal(state.marketStaff[0].leavePreference, 2);
    assert.equal(state.schedules.length, 1);
    assert.equal(state.schedules[0].petrol[0].date, '2026-12-07');
    assert.equal(state.schedules[0].market[0].date, '2026-12-07');
});

test('save persists locally before reporting a cloud-write error', async () => {
    const storage = memoryStorage();
    const store = createStorage({
        storage,
        cloudFactory: async () => ({ loadLegacy: async () => ({}), save: async () => { throw new Error('offline'); } })
    });
    await assert.rejects(() => store.save({
        petrolStaff: [{ name: 'SİNAN', gender: 'M', active: true }]
    }), /offline/);
    const saved = JSON.parse(storage.getItem('guzelel_vardiya_state_v2'));
    assert.equal(saved.petrolStaff[0].name, 'SİNAN');
});

test('local edits win over same-id cloud records while remote-only staff are preserved', async () => {
    const storage = memoryStorage({
        guzelel_vardiya_state_v2: JSON.stringify({
            version: 2, petrolStaff: [{ id: 'sinan', name: 'SİNAN', gender: 'M', active: false }]
        })
    });
    const store = createStorage({
        storage,
        cloudFactory: async () => ({
            loadLegacy: async () => ({
                petrolStaff: [{ isim: 'SİNAN', cinsiyet: 'E', aktif: true }, { isim: 'ALİ', cinsiyet: 'E' }]
            })
        })
    });
    const { state, cloudAvailable } = await store.load();
    assert.equal(cloudAvailable, true);
    assert.equal(state.petrolStaff.length, 2);
    assert.equal(state.petrolStaff.find((p) => p.id === 'sinan').active, false);
    assert.equal(state.petrolStaff.find((p) => p.id === 'ali').name, 'ALİ');
});

test('Joker usage settings load from cloud and persist with the current state', async () => {
    const storage = memoryStorage();
    let saved;
    const store = createStorage({
        storage,
        cloudFactory: async () => ({
            loadLegacy: async () => ({ jokerUsageLimit: 3, allowFemaleMarketSupport: false }),
            save: async (state) => { saved = state; }
        })
    });
    const loaded = await store.load();
    assert.equal(loaded.state.jokerUsageLimit, 3);
    assert.equal(loaded.state.allowFemaleMarketSupport, false);

    await store.save({ ...loaded.state, jokerUsageLimit: 2, allowFemaleMarketSupport: true });
    assert.equal(saved.jokerUsageLimit, 2);
    assert.equal(saved.allowFemaleMarketSupport, true);
});

test('new-format schedules persist with numeric periods and legacy-readable assignments', async () => {
    const storage = memoryStorage();
    const store = createStorage({ storage, cloudFactory: async () => null });
    await store.save({
        petrolStaff: [{ id: 'fuel-1', name: 'SİNAN', gender: 'M', active: true }],
        marketStaff: [{ id: 'market-1', name: 'HAŞİM', gender: 'M', skill: 'both' }],
        schedules: [{
            id: '2026-12-07_1', startDate: '2026-12-07', weeks: 1,
            weekBoundaries: [{ startDate: '2026-12-07', endDate: '2026-12-13' }],
            petrol: [{ date: '2026-12-07', shifts: {
                night: ['fuel-1'], early: [], morning: [], late: [], evening: []
            }, leave: [], extraLeave: [] }],
            market: [{ date: '2026-12-07', shifts: {
                night: ['market-1'], day: ['market-1'], evening: ['market-1']
            }, leave: [], extraLeave: [] }],
            savedAt: 1
        }]
    });
    const saved = JSON.parse(storage.getItem('guzelel_vardiya_state_v2'));
    assert.equal(saved.schedules[0].weeks, 1);
    assert.deepEqual(saved.schedules[0].weekBoundaries,
        [{ startDate: '2026-12-07', endDate: '2026-12-13' }]);
    assert.deepEqual(JSON.parse(storage.getItem('guzelel_takvim_2026-12-07_7'))[0].gece, ['SİNAN']);
    assert.deepEqual(JSON.parse(storage.getItem('guzelel_market_takvim_2026-12-07_1'))[0].gece8,
        [{ isim: 'HAŞİM', cinsiyet: 'E', aktif: true, yetkinlik: 'ikisi_de',
            gecici: false, odunc: false, joker: false }]);
});
