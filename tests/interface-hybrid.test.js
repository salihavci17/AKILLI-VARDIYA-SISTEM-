const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const page = read('index.html');
const app = read('src/app.mjs');
const styles = read('style.css');

test('legacy single-page cards expose the V2 planner rather than the old scheduler', () => {
    for (const id of ['staffPanel', 'rulesPanel', 'schedulePanel', 'generateButton', 'cancelGeneration',
        'petrolStaffForm', 'marketStaffForm', 'leaveForm', 'ruleForm', 'savedScheduleSelect',
        'downloadCsv', 'downloadImage', 'shareWhatsApp', 'allowFemaleMarketSupport', 'jokerUsageLimit',
        'bulkStaffForm', 'bulkStaffGroup', 'bulkStaffField', 'bulkStaffValue',
        'printSchedule', 'scheduleStats']) {
        assert.match(page, new RegExp(`id="${id}"`));
    }
    assert.match(page, /src="src\/app\.mjs"/);
    assert.doesNotMatch(page, /src="script\.js"/);
    assert.match(styles, /#staffPanel\s*\{\s*order:\s*2/);
    assert.match(styles, /#schedulePanel\s*\{\s*order:\s*4/);
    assert.match(page, /value="12">12 hafta/);
    assert.match(page, /Kadın benzinlik personeli ek market desteği olarak kullanılabilir/);
    assert.match(app, /navigator\.share/);
    assert.match(app, /https:\/\/wa\.me\/\?text=/);
    assert.match(app, /count\.weekend\+\+/);
    assert.match(app, /updateStaffGroup\(state, group, field, value\)/);
});

test('draft edits include weekly leave and remain subject to joint validation at save', () => {
    assert.match(app, /class="editing-leave"/);
    assert.match(app, /data-field="leaveReturnDayShift"/);
    assert.match(app, /skillSelect\(person, 'marketSkill'/);
    assert.match(app, /validateJointSchedule\(input, toEngineSchedule\(currentSchedule\)\)/);
    const generation = app.slice(app.indexOf('function runGeneration()'), app.indexOf('function saveCurrentSchedule()'));
    assert.doesNotMatch(generation, /state\.schedules\.(push|splice)/);
});
