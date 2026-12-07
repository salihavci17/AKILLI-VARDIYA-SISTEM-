export const STORAGE_VERSION = 2;

export function personId(name) {
    return String(name ?? '').trim().toLocaleLowerCase('tr-TR');
}

export function getStaffHistory(state, person) {
    const shifts = {
        night: '00:00–08:00',
        day: '08:00–16:00',
        morning: '08:00–16:00',
        evening: '16:00–00:00',
        early: '07:00–15:00',
        intervalMorning: '07:00–15:00',
        late: '15:00–23:00',
        intervalEvening: '15:00–23:00'
    };
    const matches = (value) => {
        const reference = typeof value === 'object'
            ? value?.id ?? value?.staffId ?? value?.name ?? value?.isim : value;
        return reference === person.id || personId(reference) === personId(person.name);
    };
    const isAnnualLeave = (date) => state.annualLeaves.some((leave) =>
        leave.staffId === person.id && leave.start <= date && date <= leave.end);
    const history = [];
    for (const schedule of state.schedules) {
        for (const [service, days] of [['Market', schedule.market], ['Benzinlik', schedule.petrol]]) {
            for (const day of days) {
                for (const [shift, assignments] of Object.entries(day.shifts ?? {})) {
                    if ((assignments ?? []).some(matches)) {
                        history.push({
                            date: day.date,
                            service,
                            shift: shifts[shift] ?? shift,
                            kind: 'Vardiya',
                            period: schedule.startDate
                        });
                    }
                }
                if ((day.leave ?? []).some(matches)) {
                    history.push({
                        date: day.date,
                        service,
                        shift: '—',
                        kind: isAnnualLeave(day.date) ? 'Yıllık izin' : 'Haftalık izin',
                        period: schedule.startDate
                    });
                }
            }
        }
    }

    for (const entry of state.history) {
        if (!matches(entry.staffId ?? entry.personel ?? entry.id)) continue;
        const date = String(entry.date ?? entry.tarih ?? '').slice(0, 10);
        if (!date) continue;
        const rawShift = String(entry.shift ?? entry.vardiya ?? '');
        const normalized = rawShift.toLocaleLowerCase('tr-TR').replaceAll('_', '');
        let shift = shifts[rawShift] ?? rawShift;
        if (normalized.includes('gece') || normalized === 'night') shift = shifts.night;
        else if (normalized.includes('arasabah') || normalized.includes('07:00')) shift = shifts.early;
        else if (normalized.includes('araaksam') || normalized.includes('15:00')) shift = shifts.late;
        else if (normalized.includes('sabah') || normalized.includes('08:00')) shift = shifts.morning;
        else if (normalized.includes('aksam') || normalized.includes('16:00')) shift = shifts.evening;
        const service = entry.service === 'market' || entry.bolum === 'market' ? 'Market' : 'Benzinlik';
        history.push({ date, service, shift, kind: 'Geçmiş kayıt', period: 'Önceki dönem' });
    }

    const unique = new Map();
    for (const entry of history) {
        const key = `${entry.date}:${entry.service}:${entry.shift}`;
        if (!unique.has(key)) unique.set(key, entry);
    }
    return [...unique.values()].sort((a, b) =>
        b.date.localeCompare(a.date) || a.service.localeCompare(b.service, 'tr'));
}

export function emptyState() {
    return {
        version: STORAGE_VERSION,
        savedAt: 0,
        petrolStaff: [],
        marketStaff: [],
        annualLeaves: [],
        petrolRules: [],
        jokerUsageLimit: 1,
        allowFemaleMarketSupport: true,
        history: [],
        schedules: []
    };
}

function normalizeGender(value) {
    if (value === 'K' || value === 'F' || value === 'female') return 'F';
    return 'M';
}

function normalizeSkill(value, market = false) {
    if (market) {
        if (['sadece_gece', 'night'].includes(value)) return 'night';
        if (['sadece_gunduz', 'day'].includes(value)) return 'day';
        return 'both';
    }
    if (value === 'hepsi' || value === 'all') return 'all';
    if (value === 'sabah_aksam' || value === 'day-evening') return 'day-evening';
    if (value === 'sadece_sabah' || value === 'morning') return 'morning';
    if (value === 'sadece_aksam' || value === 'evening') return 'evening';
    if (value === 'sadece_gece' || value === 'night') return 'night';
    return 'all';
}

function staffRef(value) {
    if (typeof value === 'string') return personId(value);
    if (!value) return null;
    return value.id || value.staffId || personId(value.name ?? value.isim);
}

function normalizeDay(day, market) {
    const date = day.date ?? day.tarih;
    const oldSlots = market
        ? { night: day.gece8?.[0] ?? day.gecePersonel, day: day.sabah8?.[0] ?? day.gunduzPersonel, evening: day.aksam8?.[0] }
        : { night: day.gece, early: day.araSabah, morning: day.sabah, late: day.araAksam, evening: day.aksam };
    const source = day.shifts || oldSlots;
    const shifts = Object.fromEntries(Object.entries(source).map(([key, value]) => [
        key, (Array.isArray(value) ? value : value ? [value] : []).map(staffRef).filter(Boolean)
    ]));
    const leave = day.leave ?? (market
        ? [day.izinli, ...(day.ekIzinliler || [])]
        : day.haftalikIzinliler ?? day.haftalikIzinli ?? []);
    const extraLeave = day.extraLeave ?? day.ekIzinli ?? [];
    return {
        date: typeof date === 'string' ? date.slice(0, 10) : date,
        shifts,
        leave: (Array.isArray(leave) ? leave : [leave]).map(staffRef).filter(Boolean),
        extraLeave: (Array.isArray(extraLeave) ? extraLeave : [extraLeave]).map(staffRef).filter(Boolean)
    };
}

export function normalizeState(raw = {}) {
    const state = emptyState();
    state.savedAt = Number(raw.savedAt) || 0;
    const jokerUsageLimit = Number(raw.jokerUsageLimit ?? raw.marketJokerUsageLimit);
    state.jokerUsageLimit = Number.isInteger(jokerUsageLimit) && jokerUsageLimit >= 1 && jokerUsageLimit <= 84
        ? jokerUsageLimit : 1;
    state.allowFemaleMarketSupport = raw.allowFemaleMarketSupport !== false;
    state.petrolStaff = (Array.isArray(raw.petrolStaff) ? raw.petrolStaff : []).map((p) => ({
        id: p.id || personId(p.name ?? p.isim),
        name: String(p.name ?? p.isim ?? '').trim(),
        gender: normalizeGender(p.gender ?? p.cinsiyet),
        active: p.active ?? p.aktif !== false,
        skill: normalizeSkill(p.skill ?? p.yetkinlik),
        joker: p.joker === true || p.marketGorevli === true,
        marketSupport: p.marketSupport === true || p.kadinMarketDestek === true,
        marketSkill: normalizeSkill(p.marketSkill ?? p.marketYetkinlik, true),
        leavePreference: Number.isInteger(p.leavePreference) ? p.leavePreference
            : Number.isInteger(p.izinTercihi) ? p.izinTercihi : null,
        marketUsageLimit: Number.isInteger(p.marketUsageLimit) && p.marketUsageLimit >= 1 && p.marketUsageLimit <= 84
            ? p.marketUsageLimit : Number.isInteger(p.marketKullanimLimiti) &&
                p.marketKullanimLimiti >= 1 && p.marketKullanimLimiti <= 84 ? p.marketKullanimLimiti : null
    })).filter((p) => p.name);
    state.marketStaff = (Array.isArray(raw.marketStaff) ? raw.marketStaff
        : Array.isArray(raw.marketPersoneller) ? raw.marketPersoneller : []).map((p) => ({
        id: p.id || personId(p.name ?? p.isim),
        name: String(p.name ?? p.isim ?? '').trim(),
        gender: normalizeGender(p.gender ?? p.cinsiyet),
        active: p.active ?? p.aktif !== false,
        skill: normalizeSkill(p.skill ?? p.yetkinlik, true),
        temporary: p.temporary === true || p.gecici === true,
        from: p.from ?? p.baslangic ?? null,
        to: p.to ?? p.bitis ?? null,
        leavePreference: Number.isInteger(p.leavePreference) ? p.leavePreference
            : Number.isInteger(p.izinTercihi) ? p.izinTercihi : null,
        leaveReturnDayShift: p.leaveReturnDayShift === true || p.izinDonusuGunduz === true
    })).filter((p) => p.name);
    state.annualLeaves = (Array.isArray(raw.annualLeaves) ? raw.annualLeaves
        : Array.isArray(raw.izinler) ? raw.izinler : []).map((leave) => ({
        id: leave.id || `${leave.staffId || personId(leave.personel ?? leave.name)}:${leave.start ?? leave.baslangic}:${leave.end ?? leave.bitis}`,
        staffId: leave.staffId || personId(leave.personel ?? leave.name),
        start: leave.start ?? leave.baslangic,
        end: leave.end ?? leave.bitis
    })).filter((leave) => leave.staffId && leave.start && leave.end);
    state.petrolRules = (Array.isArray(raw.petrolRules) ? raw.petrolRules
        : Array.isArray(raw.kurallar) ? raw.kurallar : []).map((rule) => ({
        id: rule.id || `${rule.tip ?? 'general'}:${rule.personel ?? ''}:${rule.kural ?? rule.rule}`,
        scope: rule.scope || (rule.tip === 'personel' ? 'staff' : 'all'),
        staffId: rule.staffId || (rule.personel ? personId(rule.personel) : null),
        rule: rule.rule || rule.kural
    })).filter((rule) => rule.rule);
    state.history = Array.isArray(raw.history) ? raw.history
        : Array.isArray(raw.vardiyaHafizasi) ? raw.vardiyaHafizasi
            : Array.isArray(raw.hafiza) ? raw.hafiza : [];
    state.schedules = (Array.isArray(raw.schedules) ? raw.schedules : []).map((schedule) => {
        const startDate = schedule.startDate ?? schedule.baslangic;
        const weeks = Number(schedule.weekCount ?? (Array.isArray(schedule.weeks)
            ? schedule.weeks.length : schedule.weeks ?? schedule.adet));
        return {
            id: schedule.id || `${startDate}_${weeks}`,
            startDate,
            weeks,
            weekBoundaries: schedule.weekBoundaries ?? (Array.isArray(schedule.weeks) ? schedule.weeks : []),
            useHistory: schedule.useHistory !== false,
            petrol: (Array.isArray(schedule.petrol) ? schedule.petrol
                : Array.isArray(schedule.veri?.petrol) ? schedule.veri.petrol
                    : Array.isArray(schedule.veri) ? schedule.veri : []).map((day) => normalizeDay(day, false)),
            market: (Array.isArray(schedule.market) ? schedule.market : []).map((day) => normalizeDay(day, true)),
            savedAt: Number(schedule.savedAt ?? schedule.kaydedildi) || 0
        };
    }).filter((schedule) => schedule.startDate && schedule.weeks > 0);
    return state;
}

export function fromLegacyData(data = {}) {
    return normalizeState({
        petrolStaff: data.petrolStaff ?? data.personeller,
        marketPersoneller: data.marketStaff ?? data.marketPersoneller ?? data.market_staff,
        annualLeaves: data.annualLeaves ?? data.izinler,
        petrolRules: data.petrolRules ?? data.kurallar,
        jokerUsageLimit: data.jokerUsageLimit ?? data.marketJokerUsageLimit,
        allowFemaleMarketSupport: data.allowFemaleMarketSupport,
        history: data.history ?? data.hafiza,
        schedules: data.schedules
    });
}

export function toLegacyStaff(state) {
    return {
        jokerUsageLimit: state.jokerUsageLimit ?? 1,
        allowFemaleMarketSupport: state.allowFemaleMarketSupport !== false,
        personeller: state.petrolStaff.map((p) => ({
            isim: p.name,
            cinsiyet: p.gender === 'F' ? 'K' : 'E',
            aktif: p.active,
            yetkinlik: ({ all: 'hepsi', 'day-evening': 'sabah_aksam', morning: 'sadece_sabah',
                evening: 'sadece_aksam', night: 'sadece_gece' })[p.skill] || 'hepsi',
            joker: p.joker,
            marketGorevli: p.joker,
            kadinMarketDestek: p.marketSupport === true,
            marketYetkinlik: ({ both: 'ikisi_de', day: 'sadece_gunduz', night: 'sadece_gece' })[p.marketSkill] || 'ikisi_de',
            izinTercihi: p.leavePreference ?? null,
            marketKullanimLimiti: p.marketUsageLimit ?? null
        })),
        marketPersoneller: state.marketStaff.map((p) => ({
            isim: p.name,
            cinsiyet: p.gender === 'F' ? 'K' : 'E',
            aktif: p.active,
            yetkinlik: ({ both: 'ikisi_de', day: 'sadece_gunduz', night: 'sadece_gece' })[p.skill] || 'ikisi_de',
            gecici: p.temporary,
            baslangic: p.from,
            bitis: p.to,
            izinTercihi: p.leavePreference,
            izinDonusuGunduz: p.leaveReturnDayShift
        })),
        izinler: state.annualLeaves.map((leave) => ({
            personel: state.petrolStaff.find((p) => p.id === leave.staffId)?.name
                || state.marketStaff.find((p) => p.id === leave.staffId)?.name
                || leave.staffId,
            baslangic: leave.start,
            bitis: leave.end
        })),
        kurallar: state.petrolRules.map((rule) => ({
            tip: rule.scope === 'staff' ? 'personel' : 'genel',
            personel: state.petrolStaff.find((p) => p.id === rule.staffId)?.name,
            kural: rule.rule
        })),
        hafiza: state.history
    };
}

function legacyName(id, state) {
    const person = [...state.petrolStaff, ...state.marketStaff].find((entry) => entry.id === id);
    return person?.name || id;
}

function legacyMarketPerson(id, state) {
    const person = typeof id === 'object'
        ? { ...id, id: id.id || id.staffId }
        : state.petrolStaff.find((entry) => entry.id === id)
            || state.marketStaff.find((entry) => entry.id === id)
            || { id };
    const petrolStaff = state.petrolStaff.some((entry) => entry.id === person.id);
    const skill = state.petrolStaff.some((entry) => entry.id === person.id)
        ? person.marketSkill : person.skill;
    return {
        isim: person.name ?? person.isim ?? legacyName(person.id, state),
        cinsiyet: person.gender === 'F' || person.cinsiyet === 'K' ? 'K' : 'E',
        aktif: person.active ?? person.aktif !== false,
        yetkinlik: skill === 'night' || person.yetkinlik === 'sadece_gece' ? 'sadece_gece'
            : skill === 'day' || person.yetkinlik === 'sadece_gunduz' ? 'sadece_gunduz' : 'ikisi_de',
        gecici: person.temporary === true || person.gecici === true,
        odunc: person.borrowed === true || person.odunc === true || petrolStaff,
        joker: person.joker === true || person.odunc === true
    };
}

export function toLegacySchedule(schedule, state) {
    const petrol = schedule.petrol.map((day) => ({
        tarih: day.date,
        gece: (day.shifts.night || []).map((id) => legacyName(typeof id === 'object' ? id.id ?? id.staffId : id, state)),
        araSabah: (day.shifts.early || []).map((id) => legacyName(typeof id === 'object' ? id.id ?? id.staffId : id, state)),
        sabah: (day.shifts.morning || []).map((id) => legacyName(typeof id === 'object' ? id.id ?? id.staffId : id, state)),
        araAksam: (day.shifts.late || []).map((id) => legacyName(typeof id === 'object' ? id.id ?? id.staffId : id, state)),
        aksam: (day.shifts.evening || []).map((id) => legacyName(typeof id === 'object' ? id.id ?? id.staffId : id, state)),
        haftalikIzinli: day.leave[0] ? legacyName(day.leave[0], state) : null,
        haftalikIzinliler: day.leave.map((id) => legacyName(id, state)),
        ekIzinli: day.extraLeave.map((id) => legacyName(id, state)),
        yedek: []
    }));
    const market = schedule.market.map((day) => {
        const leave = day.leave.map((id) => legacyMarketPerson(id, state));
        const field = (slot) => (day.shifts[slot] || []).map((id) => legacyMarketPerson(id, state));
        return {
            tarih: day.date,
            tip: 'normal',
            gece8: field('night'),
            sabah8: field('day'),
            aksam8: field('evening'),
            izinli: leave[0] || null,
            ekIzinliler: leave.slice(1)
        };
    });
    return { petrol, market };
}
