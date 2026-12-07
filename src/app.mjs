import { createStorage } from './storage.mjs';
import { getStaffHistory, personId } from './model.mjs';
import { validateJointSchedule } from './scheduler.mjs';
import { buildSchedulerInput, toEngineSchedule, toStoredSchedule } from './scheduler-adapter.mjs';

const $ = (selector) => document.querySelector(selector);
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const RULE_NAMES = {
    morning: 'Sadece sabah',
    evening: 'Sadece akşam',
    night: 'Sadece gece',
    'no-night': 'Gece çalışamaz',
    'no-weekend-night': 'Hafta sonu gece çalışamaz',
    'no-monday': 'Pazartesi çalışamaz'
};
const RULE_OPTIONS = Object.entries(RULE_NAMES);
const stateStore = createStorage();
let state;
let profilePersonId = null;
let profileKind = null;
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
    return person.joker || (state.allowFemaleMarketSupport && person.gender === 'F' && person.marketSupport);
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
    $('#allowFemaleMarketSupport').checked = state.allowFemaleMarketSupport;
    $('#jokerUsageLimit').value = String(state.jokerUsageLimit);
    $('#petrolCount').textContent = state.petrolStaff.length;
    $('#marketCount').textContent = state.marketStaff.length;
    $('#petrolStaffList').innerHTML = state.petrolStaff.length
        ? state.petrolStaff.map((person) => renderStaffCard(person, 'petrol')).join('')
        : '<p class="empty-state">Henüz benzinlik personeli eklenmedi.</p>';
    $('#marketStaffList').innerHTML = state.marketStaff.length
        ? state.marketStaff.map((person) => renderStaffCard(person, 'market')).join('')
        : '<p class="empty-state">Henüz market personeli eklenmedi.</p>';

    const options = [...state.petrolStaff, ...state.marketStaff]
        .map((person) => `<option value="${escapeHtml(person.id)}">${escapeHtml(person.name)}</option>`).join('');
    $('#leaveForm [name="staffId"]').innerHTML = `<option value="">Personel seçin</option>${options}`;
    renderRulesAndLeaves();
    refreshGenerateButton();
}

function renderStaffCard(person, kind) {
    const petrol = kind === 'petrol';
    const subtitle = petrol
        ? `${person.gender === 'F' ? 'Kadın' : 'Erkek'} · ${person.skill === 'all' ? 'Tüm vardiyalar'
            : person.skill === 'day-evening' ? 'Sabah + akşam'
                : person.skill === 'morning' ? 'Sadece sabah'
                    : person.skill === 'evening' ? 'Sadece akşam' : 'Sadece gece'}`
        : `${person.temporary ? 'Geçici destek' : 'Kalıcı kadro'} · ${
            person.skill === 'both' ? 'Gece + gündüz' : person.skill === 'night' ? 'Sadece gece' : 'Sadece gündüz'}`;
    const badges = [
        `<span class="profile-badge ${person.active ? 'is-active' : 'is-passive'}">${person.active ? 'Aktif' : 'Pasif'}</span>`,
        petrol && person.joker ? '<span class="profile-badge is-joker">Joker</span>' : '',
        petrol && !person.joker && person.gender === 'F' && person.marketSupport && state.allowFemaleMarketSupport
            ? '<span class="profile-badge is-support">Market destek</span>' : ''
    ].filter(Boolean).join('');
    return `<article class="staff-card ${kind === 'market' ? 'is-market' : 'is-petrol'} ${person.gender === 'F' ? 'is-female' : ''}" data-kind="${kind}" data-id="${escapeHtml(person.id)}">
        <div class="staff-card-top">
            <span class="staff-avatar" aria-hidden="true">${escapeHtml(person.name.trim().slice(0, 1).toLocaleUpperCase('tr-TR'))}</span>
            <span class="staff-card-summary"><strong>${escapeHtml(person.name)}</strong><small>${escapeHtml(subtitle)}</small></span>
            <span class="staff-card-badges">${badges}</span>
        </div>
        <div class="staff-card-actions">
            <button class="button button-profile" data-action="profile-open" type="button">Profili düzenle</button>
            <button class="button button-delete" data-action="remove" type="button" aria-label="${escapeHtml(person.name)} personelini sil">Sil</button>
        </div>
    </article>`;
}

function renderRulesAndLeaves() {
    const generalRules = state.petrolRules.filter((rule) => rule.scope === 'all');
    $('#ruleList').innerHTML = generalRules.length
        ? generalRules.map((rule) => `<div class="staff-row" data-rule-id="${escapeHtml(rule.id)}">
            <div><strong>${escapeHtml(RULE_NAMES[rule.rule] || rule.rule)}</strong><small>Tüm benzinlik personeli</small></div>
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

function profilePerson() {
    const list = profileKind === 'petrol' ? state.petrolStaff : state.marketStaff;
    return list.find((person) => person.id === profilePersonId);
}

function renderProfileRules(person) {
    const rules = state.petrolRules.filter((rule) => rule.scope === 'staff' && rule.staffId === person.id);
    $('#profileRuleList').innerHTML = rules.length
        ? rules.map((rule) => `<div class="profile-list-item">
            <span>${escapeHtml(RULE_NAMES[rule.rule] || rule.rule)}</span>
            <button type="button" class="profile-remove" data-action="profile-rule-remove" data-rule-id="${escapeHtml(rule.id)}" aria-label="Kuralı kaldır">Kaldır</button>
        </div>`).join('')
        : '<p class="profile-empty">Bu personel için özel vardiya kuralı yok.</p>';
}

function renderProfileLeaves(person) {
    const leaves = state.annualLeaves.filter((leave) => leave.staffId === person.id);
    $('#profileLeaveList').innerHTML = leaves.length
        ? leaves.map((leave) => `<div class="profile-list-item">
            <span>${escapeHtml(leave.start)} – ${escapeHtml(leave.end)}</span>
            <button type="button" class="profile-remove" data-action="profile-leave-remove" data-leave-id="${escapeHtml(leave.id)}" aria-label="Yıllık izni kaldır">Kaldır</button>
        </div>`).join('')
        : '<p class="profile-empty">Kayıtlı yıllık izin yok.</p>';
}

function renderStaffProfile() {
    const person = profilePerson();
    if (!person) {
        $('#staffProfileDialog').close();
        return;
    }
    const petrol = profileKind === 'petrol';
    const history = getStaffHistory(state, person);
    const shifts = history.filter((entry) => entry.kind === 'Vardiya' || entry.kind === 'Geçmiş kayıt').length;
    const skillOptions = petrol
        ? [['all', 'Tüm vardiyalar'], ['day-evening', 'Sabah ve akşam'], ['morning', 'Sadece sabah'], ['evening', 'Sadece akşam'], ['night', 'Sadece gece']]
        : [['both', 'Gece ve gündüz'], ['night', 'Sadece gece'], ['day', 'Sadece gündüz']];
    const selectOptions = (options, selected) => options.map(([value, label]) =>
        `<option value="${value}" ${String(selected ?? '') === String(value) ? 'selected' : ''}>${label}</option>`).join('');
    const historyRows = history.map((entry) => `<div class="history-row">
        <time datetime="${escapeHtml(entry.date)}">${escapeHtml(entry.date)}</time>
        <span class="history-service ${entry.service === 'Market' ? 'is-market' : ''}">${entry.service}</span>
        <span>${escapeHtml(entry.shift)}</span>
        <span class="history-kind">${escapeHtml(entry.kind)}</span>
    </div>`).join('');
    const lastShift = history.find((entry) => entry.kind === 'Vardiya' || entry.kind === 'Geçmiş kayıt');
    $('#staffProfileContent').innerHTML = `
        <header class="profile-header">
            <div class="profile-heading">
                <span class="staff-avatar">${escapeHtml(person.name.trim().slice(0, 1).toLocaleUpperCase('tr-TR'))}</span>
                <div><p class="eyebrow">${petrol ? 'BENZİNLİK PERSONELİ' : 'MARKET PERSONELİ'}</p>
                    <h2 id="staffProfileTitle">${escapeHtml(person.name)}</h2>
                    <small>${person.active ? 'Aktif personel' : 'Pasif personel'} · ${shifts} vardiya kaydı${lastShift ? ` · Son vardiya ${escapeHtml(lastShift.date)}` : ''}</small>
                </div>
            </div>
            <button class="profile-close" type="button" data-action="profile-close" aria-label="Profili kapat">×</button>
        </header>
        <form id="staffProfileForm" data-kind="${profileKind}" class="profile-form">
            <section class="profile-section">
                <h3>👤 Personel bilgileri ve yetkinlik</h3>
                <div class="profile-fields">
                    <label class="field"><span>Ad soyad</span><input name="name" value="${escapeHtml(person.name)}" maxlength="80" required></label>
                    <label class="field"><span>Cinsiyet</span><select name="gender">${selectOptions([['M', 'Erkek'], ['F', 'Kadın']], person.gender)}</select></label>
                    <label class="field"><span>Çalışma durumu</span><select name="active">${selectOptions([['true', 'Aktif'], ['false', 'Pasif']], String(person.active))}</select></label>
                    <label class="field"><span>${petrol ? 'Benzinlik vardiya yetkinliği' : 'Market vardiya yetkinliği'}</span><select name="skill">${selectOptions(skillOptions, person.skill)}</select></label>
                    ${petrol ? `
                        <label class="check-field profile-check"><input name="joker" type="checkbox" ${person.joker ? 'checked' : ''}><span>Joker olarak markette görev alabilir</span></label>
                        ${person.gender === 'F' ? `<label class="check-field profile-check"><input name="marketSupport" type="checkbox" ${person.marketSupport ? 'checked' : ''}><span>Kadın market desteği olarak görev alabilir</span></label>` : ''}
                        <label class="field"><span>Market desteği yetkinliği</span><select name="marketSkill">${selectOptions([['both', 'Gece ve gündüz'], ['night', 'Sadece gece'], ['day', 'Sadece gündüz']], person.marketSkill)}</select></label>
                        <label class="field"><span>Haftalık sabit izin tercihi</span><select name="leavePreference">${selectOptions([['', 'Sistem seçsin'], ...DAYS.map((day, index) => [String(index), day])], person.leavePreference)}</select></label>
                        <label class="field"><span>Kişiye özel dönemlik market destek sınırı</span><input name="marketUsageLimit" type="number" min="1" max="84" placeholder="Genel ayarı kullan (${state.jokerUsageLimit})" value="${escapeHtml(person.marketUsageLimit ?? '')}"></label>
                        <p class="profile-hint">Kadın personel yalnız profilinde market desteği seçiliyse ve genel destek ayarı açıksa markete yazılabilir.</p>
                    ` : `
                        <label class="field"><span>Kadro türü</span><select name="temporary">${selectOptions([['false', 'Kalıcı kadro'], ['true', 'Geçici destek']], String(person.temporary))}</select></label>
                        <label class="field"><span>Haftalık izin tercihi</span><select name="leavePreference">${selectOptions([['', 'Sistem seçsin'], ...DAYS.map((day, index) => [String(index), day])], person.leavePreference)}</select></label>
                        <label class="check-field profile-check"><input name="leaveReturnDayShift" type="checkbox" ${person.leaveReturnDayShift ? 'checked' : ''}><span>İzin dönüşü gündüz vardiyasına izin ver</span></label>
                        <label class="field"><span>Geçici destek başlangıcı</span><input name="from" type="date" value="${escapeHtml(person.from || '')}"></label>
                        <label class="field"><span>Geçici destek bitişi</span><input name="to" type="date" value="${escapeHtml(person.to || '')}"></label>
                    `}
                </div>
                <div class="profile-actions"><button class="button button-primary" type="submit">Profil değişikliklerini kaydet</button></div>
            </section>
        </form>
        <div class="profile-columns">
            <section class="profile-section">
                <h3>📌 Bu personelin vardiya kuralları</h3>
                <p class="profile-hint">Bu kurallar yalnız ${escapeHtml(person.name)} için geçerlidir.</p>
                <div class="profile-add-row"><select id="profileRuleSelect" aria-label="Eklenecek personel kuralı">${selectOptions(RULE_OPTIONS, RULE_OPTIONS[0][0])}</select>
                    <button class="button button-profile" type="button" data-action="profile-rule-add">Kural ekle</button></div>
                <div id="profileRuleList" class="profile-list"></div>
            </section>
            <section class="profile-section">
                <h3>🏖️ Yıllık izinleri</h3>
                <div class="profile-add-row profile-date-row">
                    <label class="field"><span>Başlangıç</span><input id="profileLeaveStart" type="date"></label>
                    <label class="field"><span>Bitiş</span><input id="profileLeaveEnd" type="date"></label>
                    <button class="button button-profile" type="button" data-action="profile-leave-add">İzin ekle</button>
                </div>
                <div id="profileLeaveList" class="profile-list"></div>
            </section>
        </div>
        <details class="profile-section profile-history" open>
            <summary>🗓️ Vardiya ve izin geçmişi <span>${history.length} kayıt</span></summary>
            <p class="profile-hint">Kaydedilmiş çizelgeler ve eski vardiya hafızasındaki kayıtlar gösterilir.</p>
            ${historyRows ? `<div class="history-list">${historyRows}</div>` : '<p class="profile-empty">Bu personel için geçmiş kayıt bulunamadı.</p>'}
        </details>`;
    renderProfileRules(person);
    renderProfileLeaves(person);
}

function openStaffProfile(event) {
    const button = event.target.closest('[data-action="profile-open"]');
    if (!button) return;
    const card = button.closest('.staff-card');
    profileKind = card.dataset.kind;
    profilePersonId = card.dataset.id;
    renderStaffProfile();
    $('#staffProfileDialog').showModal();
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
        skill: fields.get('skill'), joker: fields.get('joker') === 'on',
        marketSupport: fields.get('gender') === 'F' && fields.get('marketSupport') === 'on',
        marketSkill: fields.get('marketSkill')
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

function saveStaffProfile(event) {
    event.preventDefault();
    const person = profilePerson();
    if (!person) return;
    const fields = new FormData(event.target);
    const name = String(fields.get('name') || '').trim();
    const duplicate = [...state.petrolStaff, ...state.marketStaff].some((entry) =>
        entry.id !== person.id && entry.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'));
    if (!name || duplicate) {
        showToast('Personel adı boş olamaz veya başka bir personelde kullanılmaktadır.', 'error');
        return;
    }

    const temporary = profileKind === 'market' && fields.get('temporary') === 'true';
    const from = profileKind === 'market' ? fields.get('from') || null : null;
    const to = profileKind === 'market' ? fields.get('to') || null : null;
    if (temporary && (!from || !to || from > to)) {
        showToast('Geçici personel için geçerli başlangıç ve bitiş tarihleri girin.', 'error');
        return;
    }

    const leavePreference = fields.get('leavePreference') || '';
    const usageLimit = fields.get('marketUsageLimit') || '';
    if (profileKind === 'petrol' && leavePreference !== '' && !/^[0-6]$/.test(leavePreference)) {
        showToast('Haftalık izin tercihi listeden seçilmelidir.', 'error');
        return;
    }
    if (profileKind === 'petrol' && usageLimit !== '' &&
        (!/^\d+$/.test(usageLimit) || Number(usageLimit) < 1 || Number(usageLimit) > 84)) {
        showToast('Kişiye özel market destek sınırı 1 ile 84 arasında tam sayı olmalıdır.', 'error');
        return;
    }

    const oldName = person.name;
    person.name = name;
    person.gender = fields.get('gender');
    person.active = fields.get('active') === 'true';
    person.skill = fields.get('skill');
    if (profileKind === 'petrol') {
        person.leavePreference = leavePreference === '' ? null : Number(leavePreference);
        person.marketUsageLimit = usageLimit === '' ? null : Number(usageLimit);
        person.joker = fields.get('joker') === 'on';
        person.marketSupport = person.gender === 'F' && fields.get('marketSupport') === 'on';
        person.marketSkill = fields.get('marketSkill');
    } else {
        person.temporary = temporary;
        person.from = from;
        person.to = to;
        person.leavePreference = fields.get('leavePreference') === ''
            ? null : Number(fields.get('leavePreference'));
        person.leaveReturnDayShift = fields.get('leaveReturnDayShift') === 'on';
    }
    for (const entry of state.history) {
        if (entry.personel === oldName) entry.personel = name;
        if (entry.name === oldName) entry.name = name;
    }
    renderStaff();
    renderStaffProfile();
    if (currentSchedule) renderSchedule();
    void persist();
    showToast(`${name} profil bilgileri güncellendi.`);
}

function addProfileRule() {
    const person = profilePerson();
    if (!person) return;
    const rule = $('#profileRuleSelect').value;
    if (state.petrolRules.some((entry) =>
        entry.scope === 'staff' && entry.staffId === person.id && entry.rule === rule)) {
        showToast('Bu kural personelin profilinde zaten kayıtlı.', 'warning');
        return;
    }
    const id = `staff:${person.id}:${rule}`;
    state.petrolRules.push({ id, scope: 'staff', staffId: person.id, rule });
    renderProfileRules(person);
    renderRulesAndLeaves();
    void persist();
}

function addProfileLeave() {
    const person = profilePerson();
    if (!person) return;
    const start = $('#profileLeaveStart').value;
    const end = $('#profileLeaveEnd').value;
    if (!start || !end || start > end) {
        showToast('Yıllık izin için geçerli başlangıç ve bitiş tarihleri girin.', 'error');
        return;
    }
    const duplicate = state.annualLeaves.some((leave) =>
        leave.staffId === person.id && leave.start === start && leave.end === end);
    if (duplicate) {
        showToast('Bu yıllık izin profilde zaten kayıtlı.', 'warning');
        return;
    }
    state.annualLeaves.push({ id: crypto.randomUUID(), staffId: person.id, start, end });
    renderProfileLeaves(person);
    renderRulesAndLeaves();
    $('#profileLeaveStart').value = '';
    $('#profileLeaveEnd').value = '';
    void persist();
}

function onStaffProfileClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const person = profilePerson();
    if (button.dataset.action === 'profile-close') {
        $('#staffProfileDialog').close();
    } else if (button.dataset.action === 'profile-rule-add') {
        addProfileRule();
    } else if (button.dataset.action === 'profile-rule-remove' && person) {
        state.petrolRules = state.petrolRules.filter((rule) =>
            !(rule.scope === 'staff' && rule.staffId === person.id && rule.id === button.dataset.ruleId));
        renderProfileRules(person);
        renderRulesAndLeaves();
        void persist();
    } else if (button.dataset.action === 'profile-leave-add') {
        addProfileLeave();
    } else if (button.dataset.action === 'profile-leave-remove' && person) {
        state.annualLeaves = state.annualLeaves.filter((leave) =>
            !(leave.staffId === person.id && leave.id === button.dataset.leaveId));
        renderProfileLeaves(person);
        renderRulesAndLeaves();
        void persist();
    }
}

function onStaffListClick(event) {
    const profileButton = event.target.closest('[data-action="profile-open"]');
    if (profileButton) {
        openStaffProfile(event);
        return;
    }
    const button = event.target.closest('[data-action="remove"]');
    if (!button) return;
    const card = button.closest('.staff-card');
    if (!card) return;
    const list = card.dataset.kind === 'petrol' ? state.petrolStaff : state.marketStaff;
    const person = list.find((entry) => entry.id === card.dataset.id);
    if (!person || !confirm(`${person.name} personeli kadrodan silinsin mi?`)) return;
    list.splice(list.indexOf(person), 1);
    state.annualLeaves = state.annualLeaves.filter((leave) => leave.staffId !== person.id);
    state.petrolRules = state.petrolRules.filter((rule) => rule.staffId !== person.id);
    renderStaff();
    void persist();
}

function addRule(form) {
    const fields = new FormData(form);
    const staffId = null;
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
    $('#petrolStaffList').addEventListener('click', onStaffListClick);
    $('#marketStaffList').addEventListener('click', onStaffListClick);
    $('#petrolStaffForm [name="gender"]').addEventListener('change', (event) => {
        $('#petrolStaffForm [name="marketSupport"]').closest('label').hidden = event.target.value !== 'F';
        if (event.target.value !== 'F') $('#petrolStaffForm [name="marketSupport"]').checked = false;
    });
    $('#staffProfileContent').addEventListener('click', onStaffProfileClick);
    $('#staffProfileContent').addEventListener('submit', (event) => {
        if (event.target.id === 'staffProfileForm') saveStaffProfile(event);
    });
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
