import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TC = require('../term-calendar.js');
const RC = require('../review-core.js');
const T = code => JSON.parse(fs.readFileSync(new URL(`../terms/${code}.json`, import.meta.url)));
const W = T('2027W');
const at = (date, h = 23, m = 59, s = 0) => TC.fromZoned(date, h, m, s, 0, RC.TZ);

// Builds a section the way cli/redate.mjs does.
function section(name, items, { from = W, to = W } = {}) {
    const red = TC.redate(items.map(([n, due]) => ({ name: n, due })), from, to);
    const rows = red.map(r => ({ ...r, current: r.due, offCalendar: r.offset != null && Math.abs(r.offset) > 6,
        action: !r.newDue ? 'no date' : r.newDue === r.due ? 'already right' : 'change' }));
    return { section: `${name}.2027W.NY`, from, to, off: red.offCalendar, rows };
}
const run = (secs, opts) => Object.fromEntries(RC.review(secs, opts).map(s => [s.section.split('.').slice(0, 2).join('.'), s]));
const M7 = 'Module 7 | Discussion';

test('one section with a different date is the one flagged (SOC201 Module 7)', () => {
    const r = run([section('SOC201.91', [[M7, at('2027-08-28')]]), section('SOC201.92', [[M7, at('2027-02-28')]]), section('SOC201.93', [[M7, at('2027-02-28')]])]);
    assert.deepEqual(['91', '92', '93'].map(n => r[`SOC201.${n}`].rows[0].action), ['check', 'already right', 'already right']);
    assert.match(r['SOC201.91'].rows[0].note, /2 other sections have Sun 2027-02-28 11:59 PM/);
});

test('a leftover 2035 placeholder is flagged when other sections have a real date (NUT208)', () => {
    const r = run([section('NUT208.91', [[M7, at('2027-02-28')]]), section('NUT208.92', [[M7, at('2035-01-01')]]), section('NUT208.93', [[M7, at('2027-02-28')]])]);
    assert.equal(r['NUT208.92'].rows[0].action, 'check');
});

test('a missing due date is flagged when other sections have one', () => {
    const r = run([section('A100.91', [[M7, null]]), section('A100.92', [[M7, at('2027-02-28')]]), section('A100.93', [[M7, at('2027-02-28')]])]);
    assert.equal(r['A100.91'].rows[0].action, 'check');
});

test('an unusual date shared by every section is a pattern, not a mistake', () => {
    const r = run([section('NR310.91', [[M7, at('2027-02-08')]]), section('NR310.92', [[M7, at('2027-02-08')]])]);
    assert.deepEqual(Object.values(r).map(s => s.rows[0].action), ['pattern', 'pattern']);
});

test('an even split near the due day is listed as differing, not flagged (live exam times)', () => {
    const r = run([section('A100.91', [[M7, at('2027-02-28')]]), section('A100.92', [[M7, at('2027-02-26', 13, 0)]])]);
    assert.ok(Object.values(r).every(s => s.rows[0].action === 'already right' && s.rows[0].differs));
});

test('in an even split, the date that is far off or a placeholder is still flagged', () => {
    for (const bad of ['2027-04-14', '2035-01-01']) {
        const r = run([section('A100.91', [[M7, at('2027-02-28')]]), section('A100.92', [[M7, at(bad)]])]);
        assert.deepEqual(Object.values(r).map(s => s.rows[0].action), ['already right', 'check'], bad);
    }
});

test('NC615 Module 8 is not flagged once confirmed, but is again if it moves', () => {
    const { items } = JSON.parse(fs.readFileSync(new URL('../confirmed.json', import.meta.url)));
    const name = 'Module 8 | Assessment: AHNCC Nurse Coaching Certification';
    const go = date => run([section('NC615.91', [[name, at(date)]])], { confirmed: items })['NC615.91'].rows[0].action;
    assert.equal(go('2027-02-28'), 'confirmed');
    assert.equal(go('2027-02-21'), 'check');
    assert.equal(run([section('NC615.91', [[name, at('2027-02-28')]])])['NC615.91'].rows[0].action, 'check');
});

test('a few seconds of difference is not a difference, a different hour is', () => {
    const go = other => run([section('A100.91', [[M7, at('2027-02-28', 23, 59, 0)]]), section('A100.92', [[M7, other]])])['A100.91'].rows[0].differs;
    assert.equal(go(at('2027-02-28', 23, 59, 49)), undefined);
    assert.match(go(at('2027-02-28', 22, 59)), /92 Sun 2027-02-28 10:59 PM/);
});

test('the COA should have no due date', () => {
    const r = run([section('A100.91', [['Course Orientation Acknowledgement', at('2027-01-17')]])]);
    assert.equal(r['A100.91'].rows[0].action, 'check');
});

test('items with the same title are paired in order', () => {
    const two = [['Module 7 | Assignment', at('2027-02-28')], ['Module 7 | Assignment', at('2027-02-26')]];
    const r = run([section('A100.91', two), section('A100.92', two)]);
    assert.ok(Object.values(r).every(s => s.rows.every(x => x.action === 'already right')));
});

test('a section still on last term\'s dates is compared by its new dates', () => {
    const old = TC.redate([{ name: M7, due: at('2027-02-28') }], W, T('2026W'))[0].newDue;
    const r = run([section('A100.91', [[M7, old]], { from: T('2026W') }), section('A100.92', [[M7, at('2027-02-28')]])]);
    assert.equal(r['A100.91'].rows[0].action, 'change');
    assert.equal(r['A100.92'].rows[0].action, 'already right');
});
