export const STORAGE_VERSION = 2;

export function personId(name) {
    return String(name ?? '').trim().toLocaleLowerCase('tr-TR');
}

export function updateStaffGroup(state, group, field, value) {
    const groups = {
        all: [...state.petrolStaff, ...state.marketStaff],
        petrol: state.petrolStaff,
        market: state.marketStaff.filter((person) => !person.temporary)
    };
    const allowed = {
        all: ['active', 'gender', 'marketSkill'],
        petrol: ['active', 'gender', 'skill', 'joker', 'marketSkill'],
        market: ['active', 'gender', 'skill', 'leavePreference', 'leaveReturnDayShift']
    };
    if (!Object.hasOwn(groups, group) || !allowed[group].includes(field)) {
        throw new TypeError('Unsupported staff group or bulk update field.');
    }

    const valueIsValid = {
        active: ['true', 'false'].includes(value),
        gender: ['M', 'F'].includes(value),
        skill: group === 'petrol'
            ? ['all', 'day-evening', 'morning', 'evening', 'night'].includes(value)
            : ['both', 'night', 'day'].includes(value),
        marketSkill: ['both', 'night', 'day'].includes(value),
        joker: ['true', 'false'].includes(value),
        leavePreference: value === '' || /^[0-6]$/.test(value),
        leaveReturnDayShift: ['true', 'false'].includes(value)
    }[field];
    if (!valueIsValid) throw new TypeError('Invalid bulk update value.');

    const staff = groups[group];
    for (const person of staff) {
        if (field === 'active' || field === 'joker' || field === 'leaveReturnDayShift') {
            person[field] = value === 'true';
        } else if (field === 'leavePreference') {
            person[field] = value === '' ? null : Number(value);
        } else if (group === 'all' && field === 'marketSkill') {
            if (state.petrolStaff.includes(person)) person.marketSkill = value;
            else person.skill = value;
        } else {
            person[field] = value;
        }
    }
    return staff.length;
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
        marketSkill: normalizeSkill(p.marketSkill ?? p.marketYetkinlik, true)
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
            marketYetkinlik: ({ both: 'ikisi_de', day: 'sadece_gunduz', night: 'sadece_gece' })[p.marketSkill] || 'ikisi_de'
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
