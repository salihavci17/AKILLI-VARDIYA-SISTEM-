import { createStorage } from './storage.mjs';
import { personId, updateStaffGroup } from './model.mjs';
import { validateJointSchedule } from './scheduler.mjs';
import { buildSchedulerInput, toEngineSchedule, toStoredSchedule } from './scheduler-adapter.mjs';

const $ = (selector) => document.querySelector(selector);
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const BULK_FIELDS = {
    all: [
        ['active', 'Çalışma durumu'],
        ['gender', 'Cinsiyet'],
        ['marketSkill', 'Market vardiya yetkinliği']
    ],
    petrol: [
        ['active', 'Çalışma durumu'],
        ['gender', 'Cinsiyet'],
        ['skill', 'Benzinlik vardiya yetkinliği'],
        ['joker', 'Joker desteği'],
        ['marketSkill', 'Market vardiya yetkinliği']
    ],
    market: [
        ['active', 'Çalışma durumu'],
        ['gender', 'Cinsiyet'],
        ['skill', 'Market vardiya yetkinliği'],
        ['leavePreference', 'Haftalık izin günü'],
        ['leaveReturnDayShift', 'İzin dönüşü gündüz vardiyası']
    ]
};
const BULK_VALUES = {
    active: [['true', 'Aktif'], ['false', 'Pasif']],
    gender: [['M', 'Erkek'], ['F', 'Kadın']],
    skill: [
        ['all', 'Tüm vardiyalar'], ['day-evening', 'Sabah ve akşam'],
        ['morning', 'Sadece sabah'], ['evening', 'Sadece akşam'], ['night', 'Sadece gece']
    ],
    marketSkill: [['both', 'Gece ve gündüz'], ['night', 'Sadece gece'], ['day', 'Sadece gündüz']],
    joker: [['true', 'Joker yap'], ['false', 'Joker özelliğini kaldır']],
    leavePreference: [['', 'Sistem seçsin'], ...DAYS.map((day, index) => [String(index), day])],
    leaveReturnDayShift: [['true', 'Açık'], ['false', 'Kapalı']]
};
const stateStore = createStorage();
let state;
let currentSchedule = null;
let originalSchedule = null;
let editing = false;
let activeWorker = null;
let toastTimer;
let pendingSave = Promise.resolve();

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
}

function dateKey(date) {
    const value = new Date(date);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function parseDate(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
}

function formatDate(value) {
    const date = parseDate(value);
    return `${date.getDate()} ${date.toLocaleDateString('tr-TR', { month: 'long' })} ${DAYS[date.getDay()]}`;
}

function showToast(message, kind = 'success') {
    const toast = $('#toast');
    toast.textContent = message;
    toast.dataset.kind = kind;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}

function showMessage(message, kind = 'success', suggestions = []) {
    const box = $('#scheduleMessage');
    box.dataset.kind = kind;
    box.innerHTML = `${escapeHtml(message)}${suggestions.length
        ? `<ul>${suggestions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}`;
    box.hidden = false;
}

function staffForId(id) {
    return state.petrolStaff.find((person) => person.id === id)
        || state.marketStaff.find((person) => person.id === id)
        || { id, name: id };
}

function canSupportMarket(person) {
    return person.joker || (state.allowFemaleMarketSupport && person.gender === 'F');
}

function renderBulkStaffFields() {
    const group = $('#bulkStaffGroup').value;
    const fields = BULK_FIELDS[group];
    const currentField = $('#bulkStaffField').value;
    const field = fields.some(([value]) => value === currentField) ? currentField : fields[0][0];
    $('#bulkStaffField').innerHTML = fields
        .map(([value, label]) => `<option value="${value}" ${value === field ? 'selected' : ''}>${label}</option>`)
        .join('');
    const values = BULK_VALUES[field];
    const currentValue = $('#bulkStaffValue').value;
    const selected = values.some(([value]) => value === currentValue) ? currentValue : values[0][0];
    $('#bulkStaffValue').innerHTML = values
        .map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`)
        .join('');
}

function persist() {
    pendingSave = pendingSave.then(async () => {
        await stateStore.save(state);
        $('#saveStatus').textContent = 'Tüm değişiklikler kaydedildi';
        $('#saveStatus').dataset.kind = 'saved';
    }).catch((error) => {
        console.error('Kayıt sırasında hata oluştu.', error);
        $('#saveStatus').textContent = 'Yerel kayıt var · Bulut eşitlenemedi';
        $('#saveStatus').dataset.kind = 'warning';
        showToast('Değişiklik bu cihazda saklandı ancak buluta eşitlenemedi. Bağlantıyı kontrol edin.', 'warning');
    });
    $('#saveStatus').textContent = 'Kaydediliyor…';
    return pendingSave;
}

function renderStaff() {
    const skillSelect = (person, field, choices, label) => `<select data-field="${field}" aria-label="${escapeHtml(person.name)} ${label}">${choices.map(([value, name]) =>
        `<option value="${value}" ${person[field] === value ? 'selected' : ''}>${name}</option>`).join('')}</select>`;
    const marketSkills = [['both', 'Gece ve gündüz'], ['night', 'Sadece gece'], ['day', 'Sadece gündüz']];
    $('#allowFemaleMarketSupport').checked = state.allowFemaleMarketSupport;
    $('#jokerUsageLimit').value = String(state.jokerUsageLimit);
    renderBulkStaffFields();
    $('#petrolCount').textContent = state.petrolStaff.length;
    $('#marketCount').textContent = state.marketStaff.length;
    $('#petrolStaffList').innerHTML = state.petrolStaff.length
        ? state.petrolStaff.map((person) => `
            <div class="staff-row" data-kind="petrol" data-id="${escapeHtml(person.id)}">
                <div><strong>${escapeHtml(person.name)}</strong><small>${person.gender === 'F' ? 'Kadın' : 'Erkek'} · ${person.joker ? 'Joker' : person.gender === 'F' && state.allowFemaleMarketSupport ? 'Kadın destek' : 'Benzinlik'}</small></div>
                <div class="staff-actions">
                    <select data-field="active" aria-label="${escapeHtml(person.name)} çalışma durumu">
                        <option value="true" ${person.active ? 'selected' : ''}>Aktif</option><option value="false" ${!person.active ? 'selected' : ''}>Pasif</option>
                    </select>
                    ${skillSelect(person, 'skill', [['all', 'Tüm vardiyalar'], ['day-evening', 'Sabah ve akşam'], ['morning', 'Sadece sabah'], ['evening', 'Sadece akşam'], ['night', 'Sadece gece']], 'vardiya yetkinliği')}
                    <label class="compact-check" title="Joker"><input data-field="joker" type="checkbox" ${person.joker ? 'checked' : ''}> Joker</label>
                    ${canSupportMarket(person) ? skillSelect(person, 'marketSkill', marketSkills, 'market yetkinliği') : ''}
                    <button data-action="remove" type="button">Sil</button>
                </div>
            </div>`).join('')
        : '<p class="empty-state">Henüz benzinlik personeli eklenmedi.</p>';
    $('#marketStaffList').innerHTML = state.marketStaff.length
        ? state.marketStaff.map((person) => `
            <div class="staff-row" data-kind="market" data-id="${escapeHtml(person.id)}">
                <div><strong>${escapeHtml(person.name)}</strong><small>${person.temporary ? 'Geçici destek' : 'Kalıcı kadro'} · ${person.skill === 'both' ? 'Gece ve gündüz' : person.skill === 'night' ? 'Gece' : 'Gündüz'}</small></div>
                <div class="staff-actions">
                    <select data-field="active" aria-label="${escapeHtml(person.name)} çalışma durumu">
                        <option value="true" ${person.active ? 'selected' : ''}>Aktif</option><option value="false" ${!person.active ? 'selected' : ''}>Pasif</option>
                    </select>
                    ${skillSelect(person, 'skill', marketSkills, 'vardiya yetkinliği')}
                    ${person.temporary ? '' : `<select data-field="leavePreference" aria-label="${escapeHtml(person.name)} izin tercihi">
                        <option value="" ${person.leavePreference == null ? 'selected' : ''}>Otomatik</option>
                        ${DAYS.map((day, index) => `<option value="${index}" ${person.leavePreference === index ? 'selected' : ''}>${day}</option>`).join('')}
                    </select>`}
                    ${person.temporary ? `<label>Başlangıç <input type="date" data-field="from" value="${escapeHtml(person.from || '')}"></label>
                        <label>Bitiş <input type="date" data-field="to" value="${escapeHtml(person.to || '')}"></label>` :
                        `<label class="compact-check"><input data-field="leaveReturnDayShift" type="checkbox" ${person.leaveReturnDayShift ? 'checked' : ''}> İzin dönüşü gündüz</label>`}
                    <button data-action="remove" type="button">Sil</button>
                </div>
            </div>`).join('')
        : '<p class="empty-state">Henüz market personeli eklenmedi.</p>';

    const options = [...state.petrolStaff, ...state.marketStaff]
        .map((person) => `<option value="${escapeHtml(person.id)}">${escapeHtml(person.name)}</option>`).join('');
    $('#leaveForm [name="staffId"]').innerHTML = `<option value="">Personel seçin</option>${options}`;
    $('#ruleForm [name="staffId"]').innerHTML = `<option value="">Tüm personel</option>${
        state.petrolStaff.map((person) => `<option value="${escapeHtml(person.id)}">${escapeHtml(person.name)}</option>`).join('')
    }`;
    renderRulesAndLeaves();
    refreshGenerateButton();
}

function renderRulesAndLeaves() {
    const ruleNames = {
        morning: 'Sadece sabah', evening: 'Sadece akşam', night: 'Sadece gece',
        'no-night': 'Gece çalışamaz', 'no-weekend-night': 'Hafta sonu gece çalışamaz',
        'no-monday': 'Pazartesi çalışamaz'
    };
    $('#ruleList').innerHTML = state.petrolRules.length
        ? state.petrolRules.map((rule) => `<div class="staff-row" data-rule-id="${escapeHtml(rule.id)}">
            <div><strong>${escapeHtml(ruleNames[rule.rule] || rule.rule)}</strong><small>${rule.staffId ? escapeHtml(staffForId(rule.staffId).name) : 'Tüm personel'}</small></div>
            <button data-action="remove-rule" type="button">Sil</button>
        </div>`).join('')
        : '<p class="empty-state">Özel kural yok. Temel dinlenme ve yetkinlik kuralları her zaman uygulanır.</p>';
    $('#leaveList').innerHTML = state.annualLeaves.length
        ? state.annualLeaves.map((leave) => `<div class="staff-row" data-leave-id="${escapeHtml(leave.id)}">
            <div><strong>${escapeHtml(staffForId(leave.staffId).name)}</strong><small>${escapeHtml(leave.start)} – ${escapeHtml(leave.end)}</small></div>
            <button data-action="remove-leave" type="button">Sil</button>
        </div>`).join('')
        : '<p class="empty-state">Kayıtlı yıllık izin yok.</p>';
}

function refreshGenerateButton() {
    $('#generateButton').disabled = state.petrolStaff.length < 8 || state.marketStaff.filter((p) => !p.temporary).length !== 3;
}

function getAssignmentIds(day, shift) {
    const assigned = day.shifts?.[shift] ?? [];
    return assigned.map((person) => typeof person === 'string' ? person : person.id ?? person.isim);
}

function renderPersonCell(ids, editable, service, date, shift) {
    if (editable) {
        const personOptions = service === 'market'
            ? [...state.marketStaff.filter((p) => !p.temporary), ...state.marketStaff.filter((p) => p.temporary), ...state.petrolStaff.filter(canSupportMarket)]
            : state.petrolStaff;
        const capacity = service === 'market' ? 1
            : shift === 'night' ? 2 : shift === 'morning' || shift === 'evening' ? 3 : 1;
        return Array.from({ length: Math.max(ids.length, capacity) }, (_, index) => {
            const selected = ids[index] || '';
            return `<select class="editing-select" data-service="${service}" data-date="${date}" data-shift="${shift}" data-index="${index}" aria-label="${escapeHtml(shift)} personel ${index + 1}">
                <option value="">Atanmamış</option>${personOptions.map((person) =>
                    `<option value="${escapeHtml(person.id)}" ${selected === person.id ? 'selected' : ''}>${escapeHtml(person.name)}</option>`
                ).join('')}</select>`;
        }).join('');
    }
    if (!ids.length) return '<span class="person-chip is-leave">—</span>';
    return ids.map((id) => {
        const staff = staffForId(id);
        const idValue = typeof id === 'string' ? id : id?.id ?? id?.staffId;
        const borrowedPerson = service === 'market'
            ? state.petrolStaff.find((person) => person.id === idValue) : null;
        const borrowed = service === 'market' && (typeof id === 'object' && id?.odunc || borrowedPerson);
        const borrowedLabel = borrowedPerson?.joker || (typeof id === 'object' && id?.joker)
            ? 'Joker' : 'Kadın destek';
        return `<span class="person-chip ${borrowed ? 'is-borrowed' : ''}"><span>${escapeHtml(staff.name)}</span>${borrowed ? `<span class="borrowed-label"> · ${borrowedLabel}</span>` : ''}</span>`;
    }).join(' ');
}

function renderScheduleDay(day, service) {
    const columns = service === 'market'
        ? [['night', '00–08'], ['day', '08–16'], ['evening', '16–00']]
        : [['night', '00–08'], ['early', '07–15'], ['morning', '08–16'], ['late', '15–23'], ['evening', '16–00']];
    const date = day.date ?? day.tarih;
    const leave = day.leave ?? day.haftalikIzinliler ?? day.izinliler ?? [];
    const leavePeople = service === 'market' ? state.marketStaff.filter((p) => !p.temporary) : state.petrolStaff;
    const leaveEditor = editing ? `<label>Haftalık izin (çoklu seçim: Ctrl/Cmd)
        <select class="editing-leave" data-service="${service}" data-date="${date}" multiple aria-label="${escapeHtml(date)} haftalık izin">
        ${leavePeople.filter((person) => !state.annualLeaves.some((entry) => entry.staffId === person.id && entry.start <= date && date <= entry.end))
            .map((person) => `<option value="${escapeHtml(person.id)}" ${leave.includes(person.id) ? 'selected' : ''}>${escapeHtml(person.name)}</option>`).join('')}
        </select></label>` : '';
    return `<tr><td>${escapeHtml(formatDate(date))}${leaveEditor}${leave.length
        ? `<div class="shift-cell">${leave.map((id) => {
            const staffId = typeof id === 'string' ? id : id.id ?? id.staffId ?? id.isim;
            const annual = state.annualLeaves.some((entry) => entry.staffId === staffId
                && entry.start <= date && date <= entry.end);
            return `<span class="person-chip is-leave ${annual ? 'is-annual-leave' : ''}">İzin · ${escapeHtml(staffForId(staffId).name)}</span>`;
        }).join('')}</div>` : ''}</td>
        ${columns.map(([key, label]) => `<td><div class="shift-cell"><span class="shift-name">${label}</span>${renderPersonCell(getAssignmentIds(day, key), editing, service, date, key)}</div></td>`).join('')}</tr>`;
}

function renderScheduleTable(days, service, weekIndex) {
    const shifts = service === 'market'
        ? [['night', 'Gece'], ['day', 'Gündüz'], ['evening', 'Akşam']]
        : [['night', 'Gece'], ['early', 'Ara sabah'], ['morning', 'Sabah'], ['late', 'Ara akşam'], ['evening', 'Akşam']];
    const headings = service === 'market'
        ? ['00:00–08:00', '08:00–16:00', '16:00–00:00']
        : ['00:00–08:00', '07:00–15:00', '08:00–16:00', '15:00–23:00', '16:00–00:00'];
    const rows = days.map((day) => renderScheduleDay(day, service)).join('');
    return `<section class="schedule-week" data-service="${service}"><h3>${service === 'market' ? 'Market' : 'Benzinlik'} · ${weekIndex + 1}. hafta</h3>
        <div class="table-wrap"><table class="schedule-table"><thead><tr><th>Tarih / izin</th>${shifts.map((shift, index) => `<th>${shift[1]}<br><small>${headings[index]}</small></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderSchedule() {
    const toolbar = $('#scheduleToolbar');
    const output = $('#scheduleOutput');
    if (!currentSchedule) {
        toolbar.hidden = true;
        output.innerHTML = '';
        $('#scheduleStats').hidden = true;
        return;
    }
    toolbar.hidden = false;
    $('#schedulePeriodLabel').textContent = `${formatDate(currentSchedule.startDate)} · ${currentSchedule.weeks} hafta`;
    $('#scheduleStateLabel').textContent = editing ? 'Düzenleme taslağı' : 'Kayıtlı çizelge';
    $('#editSchedule').hidden = editing;
    $('#saveSchedule').hidden = !editing;
    $('#cancelEdits').hidden = !editing;
    const chunks = [];
    for (let week = 0; week < currentSchedule.weeks; week++) {
        const start = week * 7;
        chunks.push(`<div class="schedule-week-group">
            ${renderScheduleTable(currentSchedule.market.slice(start, start + 7), 'market', week)}
            ${renderScheduleTable(currentSchedule.petrol.slice(start, start + 7), 'petrol', week)}
        </div>`);
    }
    output.innerHTML = chunks.join('');
    const counts = new Map([...state.petrolStaff, ...state.marketStaff].map((person) => [
        person.id, { shifts: 0, hours: 0, night: 0, weekend: 0 }
    ]));
    for (const days of [currentSchedule.market, currentSchedule.petrol]) {
        for (const day of days) {
            const weekend = [0, 6].includes(new Date(`${day.date}T00:00:00Z`).getUTCDay());
            for (const [shift, ids] of Object.entries(day.shifts || {})) {
                for (const id of ids) {
                    const key = typeof id === 'string' ? id : id.id;
                    const count = counts.get(key);
                    if (!count) continue;
                    count.shifts++;
                    count.hours += 8;
                    if (shift === 'night') count.night++;
                    if (weekend) count.weekend++;
                }
            }
        }
    }
    $('#scheduleStats').innerHTML = `<h3>📊 Dönem istatistikleri</h3><div class="stats-list">${[...counts]
        .sort((a, b) => staffForId(a[0]).name.localeCompare(staffForId(b[0]).name, 'tr'))
        .map(([id, count]) => `<span>${escapeHtml(staffForId(id).name)}: ${count.shifts} vardiya · ${count.hours} saat · ${count.night} gece · ${count.weekend} hafta sonu</span>`).join('')}</div>`;
    $('#scheduleStats').hidden = false;
}

function refreshSavedSchedules() {
    const select = $('#savedScheduleSelect');
    const schedules = [...state.schedules].sort((a, b) => b.startDate.localeCompare(a.startDate));
    select.innerHTML = schedules.length
        ? schedules.map((schedule) => `<option value="${escapeHtml(schedule.id)}">${escapeHtml(schedule.startDate)} · ${schedule.weeks} hafta</option>`).join('')
        : '<option value="">Kayıtlı çizelge yok</option>';
    $('#openSchedule').disabled = schedules.length === 0;
}

function tabTo(name) {
    document.getElementById(`${name}Panel`)?.scrollIntoView({ behavior: 'smooth' });
}

function addPetrolStaff(form) {
    const fields = new FormData(form);
    const name = String(fields.get('name') || '').trim();
    if (!name || [...state.petrolStaff, ...state.marketStaff].some((person) => person.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) {
        showToast('Bu ad boş olamaz veya başka bir personelde kullanılmaktadır.', 'error');
        return;
    }
    state.petrolStaff.push({
        id: personId(name), name, gender: fields.get('gender'), active: fields.get('active') === 'true',
        skill: fields.get('skill'), joker: fields.get('joker') === 'on', marketSkill: fields.get('marketSkill')
    });
    form.reset();
    renderStaff();
    void persist();
}

function addMarketStaff(form) {
    const fields = new FormData(form);
    const name = String(fields.get('name') || '').trim();
    const temporary = fields.get('temporary') === 'true';
    const from = fields.get('from') || null;
    const to = fields.get('to') || null;
    if (!name || [...state.petrolStaff, ...state.marketStaff].some((person) => person.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) {
        showToast('Bu ad boş olamaz veya başka bir personelde kullanılmaktadır.', 'error');
        return;
    }
    if (temporary && (!from || !to || from > to)) {
        showToast('Geçici personel için geçerli başlangıç ve bitiş tarihleri girin.', 'error');
        return;
    }
    const preference = fields.get('leavePreference');
    state.marketStaff.push({
        id: personId(name), name, gender: fields.get('gender'), active: fields.get('active') === 'true',
        skill: fields.get('skill'), temporary, from, to,
        leavePreference: preference === '' ? null : Number(preference), leaveReturnDayShift: false
    });
    form.reset();
    $('.temporary-dates').hidden = true;
    renderStaff();
    void persist();
}

function onStaffListChange(event) {
    const row = event.target.closest('.staff-row');
    if (!row || !event.target.dataset.field) return;
    const list = row.dataset.kind === 'petrol' ? state.petrolStaff : state.marketStaff;
    const person = list.find((entry) => entry.id === row.dataset.id);
    if (!person) return;
    const { field } = event.target.dataset;
    if (field === 'active') person.active = event.target.value === 'true';
    else if (field === 'joker') person.joker = event.target.checked;
    else if (field === 'leavePreference') person.leavePreference = event.target.value === '' ? null : Number(event.target.value);
    else if (field === 'leaveReturnDayShift') person.leaveReturnDayShift = event.target.checked;
    else if (field === 'skill' || field === 'marketSkill') person[field] = event.target.value;
    else if (field === 'from' || field === 'to') {
        const value = event.target.value;
        if (!value || (field === 'from' && value > person.to) || (field === 'to' && value < person.from)) {
            showToast('Geçerli bir geçici çalışma tarih aralığı girin.', 'error');
            renderStaff();
            return;
        }
        person[field] = value;
    }
    renderStaff();
    void persist();
}

function onStaffListClick(event) {
    const button = event.target.closest('[data-action="remove"]');
    if (!button) return;
    const row = button.closest('.staff-row');
    const list = row.dataset.kind === 'petrol' ? state.petrolStaff : state.marketStaff;
    const person = list.find((entry) => entry.id === row.dataset.id);
    if (!person || !confirm(`${person.name} personeli kadrodan silinsin mi?`)) return;
    list.splice(list.indexOf(person), 1);
    state.annualLeaves = state.annualLeaves.filter((leave) => leave.staffId !== person.id);
    state.petrolRules = state.petrolRules.filter((rule) => rule.staffId !== person.id);
    renderStaff();
    void persist();
}

function addRule(form) {
    const fields = new FormData(form);
    const staffId = fields.get('staffId') || null;
    const rule = fields.get('rule');
    const id = `${staffId || 'all'}:${rule}`;
    if (state.petrolRules.some((entry) => entry.id === id)) return;
    state.petrolRules.push({ id, scope: staffId ? 'staff' : 'all', staffId, rule });
    renderRulesAndLeaves();
    void persist();
}

function addLeave(form) {
    const fields = new FormData(form);
    const staffId = fields.get('staffId');
    const start = fields.get('start');
    const end = fields.get('end');
    if (start > end) {
        showToast('İzin bitişi başlangıç tarihinden önce olamaz.', 'error');
        return;
    }
    state.annualLeaves.push({ id: crypto.randomUUID(), staffId, start, end });
    form.reset();
    renderRulesAndLeaves();
    void persist();
}

function applyBulkStaffUpdate(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const group = fields.get('group');
    const field = fields.get('field');
    const value = fields.get('value');
    const count = group === 'all'
        ? state.petrolStaff.length + state.marketStaff.length
        : group === 'petrol' ? state.petrolStaff.length
            : state.marketStaff.filter((person) => !person.temporary).length;
    if (!count) {
        showToast('Bu grupta güncellenecek personel bulunmuyor.', 'error');
        return;
    }
    if (!confirm(`${count} personelin seçilen "${$('#bulkStaffField').selectedOptions[0].textContent}" kuralı güncellensin mi?`)) {
        return;
    }
    const updated = updateStaffGroup(state, group, field, value);
    renderStaff();
    void persist();
    showToast(`${updated} personelin seçilen kuralı güncellendi.`);
}

function runGeneration() {
    if (activeWorker) return;
    const startDate = $('#startDate').value;
    const weeks = Number($('#weekCount').value);
    if (!startDate) {
        showMessage('Başlangıç tarihini seçin.', 'error');
        return;
    }
    const panel = $('#progressWrap');
    panel.hidden = false;
    $('#generationProgress').removeAttribute('value');
    $('#progressLabel').textContent = 'Kurallar değerlendiriliyor…';
    $('#generateButton').disabled = true;
    $('#scheduleMessage').hidden = true;

    const useHistory = $('#useHistory').value === 'yes';
    const input = buildSchedulerInput(state, startDate, weeks, useHistory);
    const worker = new Worker(new URL('./schedule-worker.mjs', import.meta.url), { type: 'module' });
    activeWorker = worker;
    worker.onmessage = async ({ data }) => {
        if (data.type === 'progress') {
            $('#progressLabel').textContent = data.message || `Geçerli plan aranıyor… ${data.nodes || 0} adım`;
            if (Number.isFinite(data.percent)) $('#generationProgress').value = data.percent;
            return;
        }
        if (data.type === 'cancelled') {
            activeWorker = null;
            worker.terminate();
            panel.hidden = true;
            $('#generateButton').disabled = false;
            showMessage('Planlama iptal edildi; kayıtlı çizelgeler değiştirilmedi.', 'warning');
            return;
        }
        activeWorker = null;
        worker.terminate();
        panel.hidden = true;
        $('#generateButton').disabled = false;
        if (data.type === 'error' || data.ok === false) {
            const diagnostics = data.diagnostics || [];
            showMessage(
                data.message || diagnostics[0]?.message || 'Bu kurallarla geçerli bir çizelge bulunamadı.',
                'error',
                [...diagnostics.slice(1).map((item) => item.message),
                    ...diagnostics.flatMap((item) => item.suggestions || [])].filter(Boolean)
            );
            return;
        }
        const record = toStoredSchedule(data.schedule, useHistory);
        currentSchedule = record;
        editing = true;
        originalSchedule = state.schedules.find((entry) => entry.id === record.id)
            ? structuredClone(state.schedules.find((entry) => entry.id === record.id)) : null;
        renderSchedule();
        showMessage('Geçerli ortak plan bulundu. Kontrol edip “Onayla ve kaydet” ile kayıt altına alın.', 'success');
        tabTo('schedule');
    };
    worker.onerror = (error) => {
        console.error('Planlayıcı worker hatası', error);
        activeWorker = null;
        worker.terminate();
        panel.hidden = true;
        $('#generateButton').disabled = false;
        showMessage('Plan oluşturulurken beklenmeyen bir hata oluştu. Verileriniz değiştirilmedi; tekrar deneyin.', 'error');
    };
    worker.postMessage({ type: 'generate', input });
}

function saveCurrentSchedule() {
    if (!currentSchedule || !editing) return;
    const input = buildSchedulerInput(state, currentSchedule.startDate, currentSchedule.weeks,
        currentSchedule.useHistory !== false);
    const check = validateJointSchedule(input, toEngineSchedule(currentSchedule));
    if (!check.valid) {
        showMessage('Düzenlenmiş çizelgede kural ihlali var; kaydetmeden önce düzeltin.',
            'error', check.diagnostics.map((item) => item.message));
        return;
    }
    currentSchedule.savedAt = Date.now();
    const index = state.schedules.findIndex((schedule) => schedule.id === currentSchedule.id);
    if (index >= 0) state.schedules[index] = structuredClone(currentSchedule);
    else state.schedules.push(structuredClone(currentSchedule));
    originalSchedule = structuredClone(currentSchedule);
    editing = false;
    renderSchedule();
    refreshSavedSchedules();
    void persist();
    showMessage('Çizelge bu cihazda kaydedildi; bulut eşitleme durumu üst çubukta gösteriliyor.', 'success');
}

function cancelEdits() {
    currentSchedule = originalSchedule ? structuredClone(originalSchedule) : null;
    editing = false;
    renderSchedule();
}

function openSavedSchedule() {
    const schedule = state.schedules.find((entry) => entry.id === $('#savedScheduleSelect').value);
    if (!schedule) return;
    currentSchedule = structuredClone(schedule);
    originalSchedule = structuredClone(schedule);
    editing = false;
    renderSchedule();
}

function onScheduleAssignmentChange(event) {
    const leaveSelect = event.target.closest('.editing-leave');
    if (leaveSelect && currentSchedule) {
        const days = leaveSelect.dataset.service === 'market' ? currentSchedule.market : currentSchedule.petrol;
        const day = days.find((entry) => entry.date === leaveSelect.dataset.date);
        if (!day) return;
        const annual = day.leave.filter((id) => state.annualLeaves.some((entry) =>
            entry.staffId === id && entry.start <= day.date && day.date <= entry.end));
        day.leave = [...annual, ...Array.from(leaveSelect.selectedOptions, (option) => option.value)];
        renderSchedule();
        return;
    }
    const select = event.target.closest('.editing-select');
    if (!select || !currentSchedule) return;
    const dayCollection = select.dataset.service === 'market' ? currentSchedule.market : currentSchedule.petrol;
    const day = dayCollection.find((entry) => dateKey(entry.date ?? entry.tarih) === select.dataset.date);
    if (!day) return;
    const previous = structuredClone(day.shifts[select.dataset.shift] || []);
    const index = Number(select.dataset.index) || 0;
    const updated = [...previous];
    if (select.value) updated[index] = select.value;
    else updated.splice(index, 1);
    day.shifts[select.dataset.shift] = updated;
    renderSchedule();
}

function downloadCsv() {
    if (!currentSchedule) return;
    const rows = [['Tarih', 'Bölüm', 'Vardiya', 'Personel']];
    for (const [service, days] of [['Market', currentSchedule.market], ['Benzinlik', currentSchedule.petrol]]) {
        for (const day of days) {
            for (const [shift, people] of Object.entries(day.shifts || {})) {
                rows.push([day.date, service, shift, people.map((id) => staffForId(typeof id === 'string' ? id : id.id).name).join(', ')]);
            }
        }
    }
    const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(';')).join('\r\n');
    downloadBlob(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), `vardiya-${currentSchedule.startDate}.csv`);
}

function downloadBlob(blob, filename) {
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
}

function whatsappScheduleText() {
    const petrolShifts = [
        ['night', '00-08'], ['early', '07-15'], ['morning', '08-16'], ['late', '15-23'], ['evening', '16-00']
    ];
    const marketShifts = [['night', '00-08'], ['day', '08-16'], ['evening', '16-00']];
    const format = (day, shifts) => shifts.map(([key, label]) => {
        const names = (day.shifts?.[key] || []).map((id) => staffForId(typeof id === 'string' ? id : id.id).name);
        return `${label}: ${names.join(', ') || '-'}`;
    }).join(' | ');
    const lines = [`Vardiya çizelgesi · ${currentSchedule.startDate}`];
    currentSchedule.market.forEach((day, index) => {
        lines.push(`${day.date}\nMarket: ${format(day, marketShifts)}\nBenzinlik: ${format(currentSchedule.petrol[index], petrolShifts)}`);
    });
    return lines.join('\n\n');
}

function downloadShareImage({ shareToWhatsApp = false } = {}) {
    if (!currentSchedule) return;
    const hasNativeShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
    const whatsappWindow = shareToWhatsApp && !hasNativeShare ? window.open('about:blank', '_blank') : null;
    const canvas = document.createElement('canvas');
    const width = 1400, rowHeight = 50;
    const days = currentSchedule.market.length;
    canvas.width = width;
    canvas.height = 140 + days * rowHeight * 2;
    const context = canvas.getContext('2d');
    if (!context) {
        whatsappWindow?.close();
        showToast('Paylaşım görseli oluşturulamadı. Yazdır seçeneğini kullanın.', 'error');
        return;
    }
    context.fillStyle = '#f3f6f2';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#164e3b';
    context.font = 'bold 27px system-ui';
    context.fillText(`Vardiya çizelgesi · ${currentSchedule.startDate}`, 34, 48);
    const drawService = (name, shifts, daysList, yStart) => {
        context.fillStyle = '#164e3b';
        context.font = 'bold 18px system-ui';
        context.fillText(name, 34, yStart);
        const colWidth = (width - 68) / (shifts.length + 1);
        context.font = 'bold 12px system-ui';
        shifts.forEach((shift, index) => context.fillText(shift.label, 34 + colWidth * (index + 1), yStart + 25));
        daysList.forEach((day, row) => {
            const y = yStart + 38 + row * rowHeight;
            context.fillStyle = row % 2 ? '#ffffff' : '#e8f2ec';
            context.fillRect(28, y, width - 56, rowHeight);
            context.fillStyle = '#172a22';
            context.font = '12px system-ui';
            context.fillText(day.date, 36, y + 22);
            shifts.forEach((shift, index) => {
                const names = (day.shifts?.[shift.key] || []).map((id) => staffForId(typeof id === 'string' ? id : id.id).name).join(', ');
                context.fillText(names.slice(0, 32), 34 + colWidth * (index + 1), y + 22);
            });
        });
        return yStart + 38 + daysList.length * rowHeight + 20;
    };
    let y = drawService('MARKET', [
        { key: 'night', label: '00-08' }, { key: 'day', label: '08-16' }, { key: 'evening', label: '16-00' }
    ], currentSchedule.market, 78);
    drawService('BENZİNLİK', [
        { key: 'night', label: '00-08' }, { key: 'early', label: '07-15' }, { key: 'morning', label: '08-16' },
        { key: 'late', label: '15-23' }, { key: 'evening', label: '16-00' }
    ], currentSchedule.petrol, y);
    canvas.toBlob(async (blob) => {
        if (!blob) {
            whatsappWindow?.close();
            showToast('Görsel hazırlanamadı; yazdır seçeneğini kullanın.', 'error');
            return;
        }
        const filename = `vardiya-${currentSchedule.startDate}.png`;
        if (!shareToWhatsApp) {
            downloadBlob(blob, filename);
            return;
        }
        const file = typeof File === 'function' ? new File([blob], filename, { type: 'image/png' }) : null;
        if (file && navigator.share && navigator.canShare?.({ files: [file] })) {
            try {
                await navigator.share({ files: [file], title: 'Vardiya çizelgesi' });
            } catch (error) {
                if (error.name !== 'AbortError') {
                    console.error('WhatsApp paylaşımı başarısız oldu.', error);
                    downloadBlob(blob, filename);
                    showToast('Paylaşım başlatılamadı. Görseli indirip WhatsApp üzerinden gönderebilirsiniz.', 'error');
                }
            }
            return;
        }
        downloadBlob(blob, filename);
        const shareWindow = whatsappWindow || window.open(`https://wa.me/?text=${encodeURIComponent(whatsappScheduleText())}`, '_blank');
        if (shareWindow) {
            if (whatsappWindow) shareWindow.location.href = `https://wa.me/?text=${encodeURIComponent(whatsappScheduleText())}`;
            showToast('WhatsApp açıldı, çizelge görseli indirildi. Görseli mesaja ekleyin.', 'warning');
        } else {
            showToast('WhatsApp açılamadı; çizelge görseli indirildi. Görseli WhatsApp üzerinden gönderin.', 'warning');
        }
    }, 'image/png');
}

function shareViaWhatsApp() {
    downloadShareImage({ shareToWhatsApp: true });
}

function addEventListeners() {
    document.querySelectorAll('.tab').forEach((button) => button.addEventListener('click', () => tabTo(button.dataset.tab)));
    $('#petrolStaffForm').addEventListener('submit', (event) => { event.preventDefault(); addPetrolStaff(event.currentTarget); });
    $('#marketStaffForm').addEventListener('submit', (event) => { event.preventDefault(); addMarketStaff(event.currentTarget); });
    $('#bulkStaffGroup').addEventListener('change', renderBulkStaffFields);
    $('#bulkStaffField').addEventListener('change', renderBulkStaffFields);
    $('#bulkStaffForm').addEventListener('submit', applyBulkStaffUpdate);
    $('#marketStaffForm [name="temporary"]').addEventListener('change', (event) => {
        $('.temporary-dates').hidden = event.target.value !== 'true';
    });
    $('#allowFemaleMarketSupport').addEventListener('change', (event) => {
        state.allowFemaleMarketSupport = event.target.checked;
        renderStaff();
        void persist();
    });
    $('#jokerUsageLimit').addEventListener('change', (event) => {
        const limit = Number(event.target.value);
        if (!Number.isInteger(limit) || limit < 1 || limit > 84) {
            showToast('Kullanım sınırı 1 ile 84 arasında tam sayı olmalıdır.', 'error');
            event.target.value = String(state.jokerUsageLimit);
            return;
        }
        state.jokerUsageLimit = limit;
        void persist();
    });
    $('#petrolStaffList').addEventListener('change', onStaffListChange);
    $('#marketStaffList').addEventListener('change', onStaffListChange);
    $('#petrolStaffList').addEventListener('click', onStaffListClick);
    $('#marketStaffList').addEventListener('click', onStaffListClick);
    $('#ruleForm').addEventListener('submit', (event) => { event.preventDefault(); addRule(event.currentTarget); });
    $('#leaveForm').addEventListener('submit', (event) => { event.preventDefault(); addLeave(event.currentTarget); });
    $('#ruleList').addEventListener('click', (event) => {
        const button = event.target.closest('[data-action="remove-rule"]');
        if (!button) return;
        state.petrolRules = state.petrolRules.filter((rule) => rule.id !== button.closest('[data-rule-id]').dataset.ruleId);
        renderRulesAndLeaves();
        void persist();
    });
    $('#leaveList').addEventListener('click', (event) => {
        const button = event.target.closest('[data-action="remove-leave"]');
        if (!button) return;
        state.annualLeaves = state.annualLeaves.filter((leave) => leave.id !== button.closest('[data-leave-id]').dataset.leaveId);
        renderRulesAndLeaves();
        void persist();
    });
    $('#generateButton').addEventListener('click', runGeneration);
    $('#cancelGeneration').addEventListener('click', () => {
        activeWorker?.postMessage({ type: 'cancel' });
        activeWorker?.terminate();
        activeWorker = null;
        $('#progressWrap').hidden = true;
        refreshGenerateButton();
        showMessage('Planlama iptal edildi; kayıtlı çizelgeler değiştirilmedi.', 'warning');
    });
    $('#editSchedule').addEventListener('click', () => { editing = true; renderSchedule(); });
    $('#saveSchedule').addEventListener('click', saveCurrentSchedule);
    $('#cancelEdits').addEventListener('click', cancelEdits);
    $('#scheduleOutput').addEventListener('change', onScheduleAssignmentChange);
    $('#openSchedule').addEventListener('click', openSavedSchedule);
    $('#downloadCsv').addEventListener('click', downloadCsv);
    $('#downloadImage').addEventListener('click', downloadShareImage);
    $('#shareWhatsApp').addEventListener('click', shareViaWhatsApp);
    $('#printSchedule').addEventListener('click', () => window.print());
    $('#themeToggle').addEventListener('click', () => {
        const dark = document.documentElement.dataset.theme !== 'dark';
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        localStorage.setItem('vardiya-theme', dark ? 'dark' : 'light');
    });
}

async function start() {
    addEventListeners();
    $('#startDate').value = dateKey(new Date());
    document.documentElement.dataset.theme = localStorage.getItem('vardiya-theme') || 'light';
    try {
        const loaded = await stateStore.load();
        state = loaded.state;
        if (!loaded.cloudAvailable) {
            $('#saveStatus').textContent = 'Bu cihazdaki kayıtlar kullanılıyor';
            $('#saveStatus').dataset.kind = 'warning';
        } else {
            $('#saveStatus').textContent = 'Kayıtlar eşitlendi';
        }
        if (loaded.migrated) await persist();
        renderStaff();
        refreshSavedSchedules();
        const latest = [...state.schedules].sort((a, b) => b.savedAt - a.savedAt)[0];
        if (latest) {
            currentSchedule = structuredClone(latest);
            originalSchedule = structuredClone(latest);
            renderSchedule();
        }
    } catch (error) {
        console.error('Uygulama başlatılamadı.', error);
        $('#saveStatus').textContent = 'Kayıt yüklenemedi';
        showToast(error.message || 'Kayıtlar yüklenemedi; sayfayı yenileyip tekrar deneyin.', 'error');
        state = {
            petrolStaff: [], marketStaff: [], annualLeaves: [], petrolRules: [],
            jokerUsageLimit: 1, allowFemaleMarketSupport: true, history: [], schedules: []
        };
        renderStaff();
    }
}

start();
