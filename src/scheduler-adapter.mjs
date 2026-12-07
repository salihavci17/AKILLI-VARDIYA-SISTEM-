const SHIFT_NAMES = {
    night: 'night',
    morning: 'morning',
    evening: 'evening',
    early: 'intervalMorning',
    late: 'intervalEvening'
};

function daysBetween(start, end) {
    const first = Date.parse(`${start}T00:00:00Z`);
    const last = Date.parse(`${end}T00:00:00Z`);
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return [];
    return Array.from({ length: Math.floor((last - first) / 86400000) + 1 }, (_, index) =>
        new Date(first + index * 86400000).toISOString().slice(0, 10));
}

function dateList(state, id, startDate, days) {
    const dates = new Set();
    const endDate = daysBetween(startDate, new Date(
        Date.parse(`${startDate}T00:00:00Z`) + (days - 1) * 86400000
    ).toISOString().slice(0, 10));
    for (const leave of state.annualLeaves) {
        if (leave.staffId !== id) continue;
        for (const date of daysBetween(leave.start, leave.end)) {
            if (date >= startDate && date <= endDate.at(-1)) dates.add(date);
        }
    }
    return { dates, horizon: endDate };
}

function marketSkills(skill) {
    if (skill === 'night') return ['night'];
    if (skill === 'day') return ['morning', 'evening'];
    return ['night', 'morning', 'evening'];
}

function petrolSkills(skill) {
    if (skill === 'night') return ['night'];
    if (skill === 'morning') return ['morning'];
    if (skill === 'evening') return ['evening'];
    if (skill === 'day-evening') return ['morning', 'evening'];
    return ['night', 'morning', 'evening'];
}

function staffForShift(value) {
    if (typeof value === 'string') return value;
    return value?.id ?? value?.staffId ?? value?.name ?? value?.isim ?? null;
}

function historyShift(value) {
    const name = String(value ?? '').toLocaleLowerCase('tr-TR').replaceAll('_', '');
    if (name.includes('arasabah') || name === 'early' || name.includes('07:00')) return 'intervalMorning';
    if (name.includes('araaksam') || name === 'late' || name.includes('15:00')) return 'intervalEvening';
    if (name.includes('gece') || name === 'night' || name.includes('00:00')) return 'night';
    if (name.includes('sabah') || name.includes('morning') || name.includes('08:00')) return 'morning';
    if (name.includes('aksam') || name.includes('evening') || name.includes('16:00')) return 'evening';
    return SHIFT_NAMES[value] ?? null;
}

function previousShifts(state, startDate, includeHistory, people) {
    const byName = new Map(people.flatMap((person) => [
        [person.id, person.id],
        [person.name.toLocaleLowerCase('tr-TR'), person.id]
    ]));
    const entries = new Map();
    const add = (idValue, dateValue, shiftValue, priority) => {
        const id = byName.get(String(staffForShift(idValue) ?? '').toLocaleLowerCase('tr-TR'));
        const date = String(dateValue ?? '').slice(0, 10);
        const shift = historyShift(shiftValue);
        if (!id || !shift || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= startDate) return;
        const key = `${date}:${id}`;
        if ((entries.get(key)?.priority ?? -1) <= priority) entries.set(key, { id, date, shift, priority });
    };

    if (includeHistory) {
        for (const entry of state.history) {
            add(entry.personel ?? entry.staffId ?? entry.id, entry.tarih ?? entry.date,
                entry.vardiya ?? entry.shift, 0);
        }
    }
    if (includeHistory) {
        for (const schedule of [...state.schedules].sort((a, b) => a.savedAt - b.savedAt)) {
            for (const day of schedule.market) {
                for (const [shift, ids] of Object.entries(day.shifts ?? {})) {
                    for (const id of ids) add(id, day.date, shift === 'day' ? 'morning' : shift, 1);
                }
            }
            for (const day of schedule.petrol) {
                for (const [shift, ids] of Object.entries(day.shifts ?? {})) {
                    for (const id of ids) add(id, day.date, shift, 1);
                }
            }
        }
    }
    return [...entries.values()]
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
        .map(({ id, date, shift }) => ({ id, date, shift }));
}

export function buildSchedulerInput(state, startDate, weeks, includeHistory = true) {
    const days = weeks * 7;
    const permanent = state.marketStaff.filter((person) => !person.temporary);
    const temporary = state.marketStaff.filter((person) => person.temporary);
    const allPeople = [...state.petrolStaff, ...state.marketStaff];
    const annual = new Map();
    for (const person of allPeople) annual.set(person.id, dateList(state, person.id, startDate, days));

    const marketPerson = (person, isTemporary) => {
        const leave = annual.get(person.id);
        const unavailable = isTemporary
            ? leave.horizon.filter((date) => (person.from && date < person.from) || (person.to && date > person.to))
            : [];
        return {
            id: person.id,
            gender: person.gender,
            skills: marketSkills(person.skill),
            annualLeave: [...new Set([...leave.dates, ...unavailable])].sort(),
            ...(!isTemporary && person.leaveReturnDayShift ? { leaveReturnDayShift: true } : {}),
            ...(!isTemporary && Number.isInteger(person.leavePreference)
                ? { weeklyRest: person.leavePreference } : {})
        };
    };
    const petrol = state.petrolStaff.map((person) => ({
        id: person.id,
        gender: person.gender,
        skills: petrolSkills(person.skill),
        marketSkills: marketSkills(person.marketSkill),
        joker: person.joker,
        marketSupport: person.marketSupport,
        ...(Number.isInteger(person.leavePreference) ? { weeklyRest: person.leavePreference } : {}),
        ...(Number.isInteger(person.marketUsageLimit) ? { marketUsageLimit: person.marketUsageLimit } : {}),
        preference: person.active ? 'active' : 'passive',
        annualLeave: [...annual.get(person.id).dates]
    }));

    return {
        startDate,
        days,
        jokerUsageLimit: state.jokerUsageLimit,
        allowFemaleMarketSupport: state.allowFemaleMarketSupport,
        market: {
            permanent: permanent.map((person) => marketPerson(person, false)),
            temporary: temporary.map((person) => marketPerson(person, true))
        },
        petrol: { staff: petrol },
        previousShifts: previousShifts(state, startDate, includeHistory, allPeople),
        rules: state.petrolRules.map(({ staffId, scope, rule }) => ({
            staffId: scope === 'all' ? null : staffId,
            rule
        }))
    };
}

export function toStoredSchedule(schedule, useHistory = true) {
    const weekBoundaries = Array.isArray(schedule.weeks) ? schedule.weeks : [];
    return {
        id: `${schedule.startDate}_${weekBoundaries.length}`,
        startDate: schedule.startDate,
        weeks: weekBoundaries.length,
        weekBoundaries,
        useHistory,
        petrol: schedule.petrol,
        market: schedule.market,
        savedAt: Date.now()
    };
}

export function toEngineSchedule(schedule) {
    const weekBoundaries = schedule.weekBoundaries?.length
        ? schedule.weekBoundaries
        : Array.from({ length: schedule.weeks }, (_, index) => {
            const start = Date.parse(`${schedule.startDate}T00:00:00Z`) + index * 7 * 86400000;
            const end = start + Math.min(6, schedule.weeks * 7 - index * 7 - 1) * 86400000;
            return {
                startDate: new Date(start).toISOString().slice(0, 10),
                endDate: new Date(end).toISOString().slice(0, 10)
            };
        });
    return { ...schedule, weeks: weekBoundaries };
}
