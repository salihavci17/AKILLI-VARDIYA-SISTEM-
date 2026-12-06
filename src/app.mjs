import { createStorage } from './storage.mjs';
import { personId } from './model.mjs';
import { validateJointSchedule } from './scheduler.mjs';
import { buildSchedulerInput, toEngineSchedule, toStoredSchedule } from './scheduler-adapter.mjs';

const $ = (selector) => document.querySelector(selector);
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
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
    $('#petrolCount').textContent = state.petrolStaff.length;
    $('#marketCount').textContent = state.marketStaff.length;
    $('#petrolStaffList').innerHTML = state.petrolStaff.length
        ? state.petrolStaff.map((person) => `
            <div class="staff-row" data-kind="petrol" data-id="${escapeHtml(person.id)}">
                <div><strong>${escapeHtml(person.name)}</strong><small>${person.gender === 'F' ? 'Kadın' : 'Erkek'} · ${person.joker ? 'Joker' : 'Benzinlik'}</small></div>
                <div class="staff-actions">
                    <select data-field="active" aria-label="${escapeHtml(person.name)} çalışma durumu">
                        <option value="true" ${person.active ? 'selected' : ''}>Aktif</option><option value="false" ${!person.active ? 'selected' : ''}>Pasif</option>
                    </select>
                    <label class="compact-check" title="Joker"><input data-field="joker" type="checkbox" ${person.joker ? 'checked' : ''}> Joker</label>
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
                    ${person.temporary ? '' : `<select data-field="leavePreference" aria-label="${escapeHtml(person.name)} izin tercihi">
                        <option value="" ${person.leavePreference == null ? 'selected' : ''}>Otomatik</option>
                        ${DAYS.map((day, index) => `<option value="${index}" ${person.leavePreference === index ? 'selected' : ''}>${day}</option>`).join('')}
                    </select>`}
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
            ? [...state.marketStaff.filter((p) => !p.temporary), ...state.marketStaff.filter((p) => p.temporary), ...state.petrolStaff.filter((p) => p.joker)]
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
        const borrowed = service === 'market' && (typeof id === 'object' && id?.odunc
            || state.petrolStaff.some((person) => person.id === idValue && person.joker));
        return `<span class="person-chip ${borrowed ? 'is-borrowed' : ''}"><span>${escapeHtml(staff.name)}</span>${borrowed ? '<span class="borrowed-label"> · Joker</span>' : ''}</span>`;
    }).join(' ');
}

function renderScheduleDay(day, service) {
    const columns = service === 'market'
        ? [['night', '00–08'], ['day', '08–16'], ['evening', '16–00']]
        : [['night', '00–08'], ['early', '07–15'], ['morning', '08–16'], ['late', '15–23'], ['evening', '16–00']];
    const date = day.date ?? day.tarih;
    const leave = day.leave ?? day.haftalikIzinliler ?? day.izinliler ?? [];
    return `<tr><td>${escapeHtml(formatDate(date))}${leave.length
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
    document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((panel) => {
        const active = panel.id === `${name}Panel`;
        panel.classList.toggle('is-active', active);
        panel.hidden = !active;
    });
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
            $('#progressLabel').textContent = data.message;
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
        const previous = state.schedules.findIndex((entry) => entry.id === record.id);
        if (previous >= 0) state.schedules.splice(previous, 1, record);
        else state.schedules.push(record);
        currentSchedule = record;
        editing = true;
        originalSchedule = structuredClone(record);
        renderSchedule();
        refreshSavedSchedules();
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
    if (!originalSchedule) return;
    currentSchedule = structuredClone(originalSchedule);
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
    const input = buildSchedulerInput(state, currentSchedule.startDate, currentSchedule.weeks,
        currentSchedule.useHistory !== false);
    const validation = validateJointSchedule(input, toEngineSchedule(currentSchedule));
    if (!validation.valid) {
        day.shifts[select.dataset.shift] = previous;
        renderSchedule();
        showToast(validation.diagnostics[0]?.message || 'Bu atama kurallara uymuyor.', 'error');
        return;
    }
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

function downloadShareImage() {
    if (!currentSchedule) return;
    const canvas = document.createElement('canvas');
    const width = 1400, rowHeight = 50;
    const days = currentSchedule.market.length;
    canvas.width = width;
    canvas.height = 140 + days * rowHeight * 2;
    const context = canvas.getContext('2d');
    if (!context) {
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
    canvas.toBlob((blob) => {
        if (blob) downloadBlob(blob, `vardiya-${currentSchedule.startDate}.png`);
        else showToast('Görsel hazırlanamadı; yazdır seçeneğini kullanın.', 'error');
    }, 'image/png');
}

function addEventListeners() {
    document.querySelectorAll('.tab').forEach((button) => button.addEventListener('click', () => tabTo(button.dataset.tab)));
    $('#petrolStaffForm').addEventListener('submit', (event) => { event.preventDefault(); addPetrolStaff(event.currentTarget); });
    $('#marketStaffForm').addEventListener('submit', (event) => { event.preventDefault(); addMarketStaff(event.currentTarget); });
    $('#marketStaffForm [name="temporary"]').addEventListener('change', (event) => {
        $('.temporary-dates').hidden = event.target.value !== 'true';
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
        $('#generateButton').disabled = false;
    });
    $('#editSchedule').addEventListener('click', () => { editing = true; renderSchedule(); });
    $('#saveSchedule').addEventListener('click', saveCurrentSchedule);
    $('#cancelEdits').addEventListener('click', cancelEdits);
    $('#scheduleOutput').addEventListener('change', onScheduleAssignmentChange);
    $('#openSchedule').addEventListener('click', openSavedSchedule);
    $('#downloadCsv').addEventListener('click', downloadCsv);
    $('#downloadImage').addEventListener('click', downloadShareImage);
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
        state = { petrolStaff: [], marketStaff: [], annualLeaves: [], petrolRules: [], history: [], schedules: [] };
        renderStaff();
    }
}

start();
