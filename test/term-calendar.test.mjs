// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TC = require('../term-calendar.js');
const term = code => JSON.parse(fs.readFileSync(new URL(`../terms/${code}.json`, import.meta.url)));

test('2027W module due dates: M1 Sun Jan 17 to M15 Fri Apr 23', () => {
    const t = term('2027W');
    assert.deepEqual(TC.checkTerm(t), []);
    const rows = TC.moduleTable(t);
    assert.equal(rows.length, 15);
    assert.deepEqual(rows[0], { module: 1, date: '2027-01-17', weekday: 'Sun' });
    assert.deepEqual(rows[13], { module: 14, date: '2027-04-18', weekday: 'Sun' });
    assert.deepEqual(rows[14], { module: 15, date: '2027-04-23', weekday: 'Fri' });
});

test('break weeks push later modules back a week', () => {
    const t = { ...term('2027W'), breaks: [{ weekStart: '2027-03-01', label: 'Break' }], end: '2027-05-02' };
    assert.equal(TC.moduleDue(t, 7), '2027-02-28');
    assert.equal(TC.moduleDue(t, 8), '2027-03-14');
    assert.equal(TC.moduleDue(t, 15), '2027-04-30');
});

test('ET wall clock round-trips across daylight saving', () => {
    for (const iso of ['2027-03-15T03:59:25.232Z', '2027-02-08T04:59:49.256Z', '2027-11-08T04:59:00.000Z']) {
        const z = TC.toZoned(iso, 'America/New_York');
        assert.equal(TC.fromZoned(z.date, z.h, z.m, z.s, z.ms, 'America/New_York'), iso);
    }
});

test('NC621 2026W -> 2027W reproduces the hand move exactly', () => {
    const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/nc621_2026W_to_2027W.json', import.meta.url)));
    const rows = TC.redate(fx.items.map(i => ({ name: i.name, due: i.old })), term(fx.from), term(fx.to));
    rows.forEach((r, i) => assert.equal(r.newDue, fx.items[i].expected, `${r.name}: got ${r.newDue}, expected ${fx.items[i].expected}`));
    assert.equal(rows.filter(r => r.status === 'check').length, 0);
    // Monday items keep their +1 day offset; module 15 lands on the Friday.
    assert.ok(rows.some(r => r.offset === 1));
    assert.equal(TC.fmtZoned(rows.find(r => r.module === 15).newDue, 'America/New_York'), 'Fri 2027-04-23 11:59 PM');
});

test('detects the old term from the dates', () => {
    const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/nc621_2026W_to_2027W.json', import.meta.url)));
    const t = TC.detectTerm([term('2026W'), term('2027W')], fx.items.map(i => i.old).filter(Boolean));
    assert.equal(t.code, '2026W');
});

test('flags items it cannot place instead of guessing', () => {
    const rows = TC.redate([
        { name: 'Midterm', due: '2026-02-05T04:59:00.000Z' }, // Wed, not near a module due day
        { name: 'Module 3 | Late item', due: '2026-03-01T04:59:00.000Z' },
        { name: 'Final Grade', due: '2030-01-01T23:14:00.000Z' },
        { name: 'COA', due: null },
    ], term('2026W'), term('2027W'));
    assert.deepEqual(rows.map(r => r.status), ['check', 'check', 'keep', 'keep']);
});

test('holidays are flagged, not moved', () => {
    const to = { ...term('2027W'), holidays: [{ date: '2027-01-18', label: 'MLK Day' }] };
    const [r] = TC.redate([{ name: 'Module 1 | Monday item', due: '2026-01-13T04:59:00.000Z' }], term('2026W'), to);
    assert.equal(TC.toZoned(r.newDue, 'America/New_York').date, '2027-01-18');
    assert.match(r.note, /MLK Day/);
});

test('an item with no module number takes it from its date', () => {
    const [r] = TC.redate([{ name: 'Midterm Clinical Evaluation', due: '2026-03-02T04:59:00.000Z' }], term('2026W'), term('2027W'));
    assert.equal(r.module, 8);
    assert.equal(TC.fmtZoned(r.newDue, 'America/New_York'), 'Sun 2027-03-07 11:59 PM');
    assert.match(r.note, /taken from its date/);
});

test('a course running a week behind the calendar keeps that shift, without flagging each item', () => {
    const items = [1, 2, 3, 4, 5, 6].map(n => ({ name: `Module ${n} | Discussion`, due: TC.fromZoned(TC.addDays(TC.moduleDue(term('2026W'), n), 7), 23, 59, 0, 0, 'America/New_York') }));
    const rows = TC.redate(items, term('2026W'), term('2027W'));
    assert.equal(rows.weekShift, 1);
    assert.equal(rows.filter(r => r.status === 'check').length, 0);
    assert.equal(TC.toZoned(rows[0].newDue, 'America/New_York').date, '2027-01-24');
});

test('the same instant written another way counts as unchanged', () => {
    const [r] = TC.redate([{ name: 'Module 1 | Quiz', due: '2027-01-18T04:59:00Z' }], term('2027W'), term('2027W'));
    assert.equal(r.status, 'keep');
});
