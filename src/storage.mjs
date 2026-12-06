import { emptyState, fromLegacyData, normalizeState, toLegacySchedule, toLegacyStaff } from './model.mjs';

const STATE_KEY = 'guzelel_vardiya_state_v2';
const LEGACY_KEYS = {
    petrolStaff: 'guzelel_personeller',
    annualLeaves: 'guzelel_izinler',
    history: 'guzelel_hafiza',
    petrolRules: 'guzelel_kurallar',
    marketStaff: 'guzelel_market_personeller'
};

function readJson(storage, key) {
    try {
        const value = storage?.getItem(key);
        return value ? JSON.parse(value) : null;
    } catch (error) {
        console.error(`Kayıt okunamadı: ${key}`, error);
        return null;
    }
}

function unionById(localItems, remoteItems, idOf) {
    const merged = new Map((remoteItems || []).map((item) => [idOf(item), item]));
    for (const item of localItems || []) merged.set(idOf(item), item);
    return [...merged.values()];
}

function mergeStates(local, remote, preferLocalSettings = false) {
    const a = normalizeState(local);
    const b = normalizeState(remote);
    const schedules = new Map(b.schedules.map((schedule) => [schedule.id, schedule]));
    for (const schedule of a.schedules) {
        const previous = schedules.get(schedule.id);
        if (!previous || schedule.savedAt >= previous.savedAt) schedules.set(schedule.id, schedule);
    }
    return normalizeState({
        ...b,
        ...a,
        savedAt: Math.max(a.savedAt, b.savedAt),
        jokerUsageLimit: preferLocalSettings ? a.jokerUsageLimit : b.jokerUsageLimit,
        allowFemaleMarketSupport: preferLocalSettings
            ? a.allowFemaleMarketSupport : b.allowFemaleMarketSupport,
        petrolStaff: unionById(a.petrolStaff, b.petrolStaff, (p) => p.id),
        marketStaff: unionById(a.marketStaff, b.marketStaff, (p) => p.id),
        annualLeaves: unionById(a.annualLeaves, b.annualLeaves,
            (leave) => `${leave.staffId}:${leave.start}:${leave.end}`),
        petrolRules: unionById(a.petrolRules, b.petrolRules, (rule) => rule.id),
        history: a.history.length ? a.history : b.history,
        schedules: [...schedules.values()]
    });
}

function localLegacyData(storage) {
    const data = {};
    for (const [field, key] of Object.entries(LEGACY_KEYS)) data[field] = readJson(storage, key);
    const fuelSchedules = new Map();
    const marketSchedules = new Map();
    try {
        for (let index = 0; index < (storage?.length || 0); index++) {
            const key = storage.key(index);
            const fuel = /^guzelel_takvim_(\d{4}-\d{2}-\d{2})_(\d+)$/.exec(key || '');
            const market = /^guzelel_market_takvim_(\d{4}-\d{2}-\d{2})_(\d+)$/.exec(key || '');
            if (fuel) fuelSchedules.set(`${fuel[1]}_${Number(fuel[2]) / 7}`, {
                startDate: fuel[1], weeks: Number(fuel[2]) / 7, petrol: readJson(storage, key), market: []
            });
            if (market) marketSchedules.set(`${market[1]}_${market[2]}`, {
                startDate: market[1], weeks: Number(market[2]), petrol: [], market: readJson(storage, key)
            });
        }
    } catch (error) {
        console.error('Eski dönem kayıtları listelenemedi', error);
    }
    const schedules = new Map(fuelSchedules);
    for (const [key, schedule] of fuelSchedules) {
        const market = marketSchedules.get(key);
        if (market) schedule.market = market.market;
    }
    for (const [key, schedule] of marketSchedules) {
        if (!schedules.has(key)) schedules.set(key, schedule);
    }
    data.schedules = [...schedules.values()];
    return data;
}

function combineLegacySchedules(fuelDocs, marketDocs) {
    const schedules = new Map();
    const add = (docs, type) => {
        for (const entry of docs) {
            const match = new RegExp(type === 'petrol'
                ? '^guzelel_takvim_(\\d{4}-\\d{2}-\\d{2})_(\\d+)$'
                : '^guzelel_market_takvim_(\\d{4}-\\d{2}-\\d{2})_(\\d+)$').exec(entry.id);
            if (!match || !Array.isArray(entry.data)) continue;
            const weeks = type === 'petrol' ? Number(match[2]) / 7 : Number(match[2]);
            const id = `${match[1]}_${weeks}`;
            const schedule = schedules.get(id) || {
                id, startDate: match[1], weeks, petrol: [], market: [], savedAt: 0
            };
            schedule[type] = entry.data;
            schedules.set(id, schedule);
        }
    };
    add(fuelDocs, 'petrol');
    add(marketDocs, 'market');
    return [...schedules.values()];
}

async function createCloudAdapter() {
    if (typeof window === 'undefined' || !window.fetch) return null;
    const [{ initializeApp }, firestore] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/12.13.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js')
    ]);
    const app = initializeApp({
        apiKey: 'AIzaSyD93G1P_IkoqZ7mWLfpLr55sw5KaPD2kP4',
        authDomain: 'vardiya-sistemi-fe09f.firebaseapp.com',
        projectId: 'vardiya-sistemi-fe09f',
        storageBucket: 'vardiya-sistemi-fe09f.firebasestorage.app',
        messagingSenderId: '754893454073',
        appId: '1:754893454073:web:d692f66f34cc075c0f4028'
    });
    const db = firestore.getFirestore(app);
    const { collection, doc, getDoc, getDocs, setDoc } = firestore;
    const readList = async (name, id) => {
        const snapshot = await getDoc(doc(db, name, id));
        return snapshot.exists() ? snapshot.data().data : null;
    };
    const readRulesDocument = async () => {
        const snapshot = await getDoc(doc(db, 'kurallar', 'liste'));
        return snapshot.exists() ? snapshot.data() : null;
    };
    return {
        async loadLegacy() {
            const [petrolStaff, annualLeaves, history, rulesDocument, marketStaff, fuel, market] =
                await Promise.all([
                    readList('personeller', 'liste'),
                    readList('izinler', 'liste'),
                    readList('hafiza', 'gecmis'),
                    readRulesDocument(),
                    readList('market_personeller', 'liste'),
                    getDocs(collection(db, 'takvimler')),
                    getDocs(collection(db, 'market_takvimler'))
                ]);
            return {
                petrolStaff, annualLeaves, history, marketStaff,
                petrolRules: rulesDocument?.data,
                ...rulesDocument?.settings,
                schedules: combineLegacySchedules(
                    fuel.docs.map((snapshot) => ({ id: snapshot.id, data: snapshot.data().data })),
                    market.docs.map((snapshot) => ({ id: snapshot.id, data: snapshot.data().data }))
                )
            };
        },
        async save(state) {
            const legacy = toLegacyStaff(state);
            const writes = [
                setDoc(doc(db, 'personeller', 'liste'), { data: legacy.personeller }),
                setDoc(doc(db, 'izinler', 'liste'), { data: legacy.izinler }),
                setDoc(doc(db, 'kurallar', 'liste'), {
                    data: legacy.kurallar,
                    settings: {
                        jokerUsageLimit: legacy.jokerUsageLimit,
                        allowFemaleMarketSupport: legacy.allowFemaleMarketSupport
                    }
                }),
                setDoc(doc(db, 'hafiza', 'gecmis'), { data: legacy.hafiza }),
                setDoc(doc(db, 'market_personeller', 'liste'), { data: legacy.marketPersoneller })
            ];
            for (const schedule of state.schedules) {
                const dayCount = schedule.weeks * 7;
                const fuelKey = `guzelel_takvim_${schedule.startDate}_${dayCount}`;
                const marketKey = `guzelel_market_takvim_${schedule.startDate}_${schedule.weeks}`;
                const legacySchedule = toLegacySchedule(schedule, state);
                if (schedule.petrol.length) {
                    writes.push(setDoc(doc(db, 'takvimler', fuelKey), { data: legacySchedule.petrol }));
                }
                if (schedule.market.length) {
                    writes.push(setDoc(doc(db, 'market_takvimler', marketKey), { data: legacySchedule.market }));
                }
            }
            const latest = [...state.schedules].sort((a, b) => b.savedAt - a.savedAt)[0];
            if (latest) {
                const legacyLatest = toLegacySchedule(latest, state);
                if (legacyLatest.petrol.length) writes.push(setDoc(doc(db, 'takvimler', 'son_kayit'), {
                    data: { baslangic: latest.startDate, adet: latest.weeks * 7,
                        veri: legacyLatest.petrol, kaydedildi: latest.savedAt }
                }));
                if (legacyLatest.market.length) writes.push(setDoc(doc(db, 'market_takvimler', 'son_kayit'), {
                    data: { baslangic: latest.startDate, adet: latest.weeks,
                        veri: legacyLatest.market, kaydedildi: latest.savedAt }
                }));
            }
            await Promise.all(writes);
        }
    };
}

export function createStorage({ storage = globalThis.localStorage, cloudFactory = createCloudAdapter } = {}) {
    let cloudPromise;

    async function cloud() {
        cloudPromise ||= cloudFactory();
        return cloudPromise;
    }

    return {
        async load() {
            const stored = readJson(storage, STATE_KEY);
            const local = stored ? normalizeState(stored) : fromLegacyData(localLegacyData(storage));
            let remote = emptyState();
            let cloudAvailable = false;
            try {
                const adapter = await cloud();
                if (adapter) {
                    remote = fromLegacyData(await adapter.loadLegacy());
                    cloudAvailable = true;
                }
            } catch (error) {
                console.error('Bulut kayıtları yüklenemedi; yerel kayıtlar kullanılacak.', error);
            }
            const hasLocalSettings = stored && (
                (Number.isInteger(stored.jokerUsageLimit) &&
                    stored.jokerUsageLimit >= 1 && stored.jokerUsageLimit <= 84) ||
                typeof stored.allowFemaleMarketSupport === 'boolean'
            );
            const state = mergeStates(local, remote, hasLocalSettings);
            return { state, cloudAvailable, migrated: !stored };
        },
        async save(rawState) {
            const state = normalizeState({ ...rawState, savedAt: Date.now() });
            storage?.setItem(STATE_KEY, JSON.stringify(state));
            for (const schedule of state.schedules) {
                const legacy = toLegacySchedule(schedule, state);
                if (legacy.petrol.length) {
                    storage?.setItem(`guzelel_takvim_${schedule.startDate}_${schedule.weeks * 7}`,
                        JSON.stringify(legacy.petrol));
                }
                if (legacy.market.length) {
                    storage?.setItem(`guzelel_market_takvim_${schedule.startDate}_${schedule.weeks}`,
                        JSON.stringify(legacy.market));
                }
            }
            const adapter = await cloud();
            if (adapter) await adapter.save(state);
            return state;
        },
        saveSchedule(rawState, schedule) {
            const state = normalizeState(rawState);
            const record = {
                ...schedule,
                id: `${schedule.startDate}_${schedule.weeks}`,
                savedAt: Date.now()
            };
            const schedules = new Map(state.schedules.map((entry) => [entry.id, entry]));
            schedules.set(record.id, record);
            return this.save({ ...state, schedules: [...schedules.values()] });
        }
    };
}
