const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.mjs'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('print uses A4 landscape and keeps each weekly pair together', () => {
    assert.match(styles, /@page\s*\{\s*size:\s*A4 landscape;/);
    assert.match(styles, /\.schedule-week-group\s*\{[^}]*break-inside:\s*avoid/);
    assert.match(styles, /\.schedule-week-group \+ \.schedule-week-group\s*\{[^}]*break-before:\s*page/);
    assert.match(styles, /\.schedule-week\[data-service="petrol"\]\s*\{\s*order:\s*1;/);
    assert.match(styles, /\.schedule-week\[data-service="market"\]\s*\{\s*order:\s*2;/);
});

test('print removes leave annotations without hiding staff names', () => {
    assert.match(app, /class="borrowed-label"/);
    assert.match(app, /is-annual-leave/);
    assert.match(styles, /\.borrowed-label, \.is-annual-leave, \.editing-select \{\s*display:\s*none !important;/);
    assert.match(app, /escapeHtml\(staff\.name\)/);
});

test('print keeps readable, wrapping names and all weekly schedule rows', () => {
    assert.match(styles, /\.schedule-table tbody tr\s*\{\s*height:\s*10\.5mm;\s*break-inside:\s*avoid;/);
    assert.match(styles, /\.person-chip\s*\{[^}]*display:\s*inline-block;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*anywhere;/);
    assert.match(app, /days\.map\(\(day\) => renderScheduleDay\(day, service\)\)/);
    assert.match(app, /currentSchedule\.market\.slice\(start, start \+ 7\)/);
    assert.match(app, /currentSchedule\.petrol\.slice\(start, start \+ 7\)/);
});

test('one shared planner action and one saved-schedule opener are exposed', () => {
    assert.equal((page.match(/id="generateButton"/g) || []).length, 1);
    assert.equal((page.match(/id="openSchedule"/g) || []).length, 1);
    assert.equal((page.match(/id="savedScheduleSelect"/g) || []).length, 1);
    assert.doesNotMatch(page, /id="marketTakvimOlusturBtn"|id="takvimOlusturBtn"/);
});
