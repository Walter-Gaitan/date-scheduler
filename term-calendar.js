/*
 * term-calendar.js
 * Term calendars and re-dating: move a course's due dates from one term to
 * another. Works in the browser (window.TermCalendar) and in Node.
 *
 * A term calendar (terms/<code>.json) says when each module is due:
 *   {
 *     "code": "2027W", "name": "2027 Winter",
 *     "start": "2027-01-11",            first day of week 1 (a Monday)
 *     "end": "2027-04-25",
 *     "modules": 15,
 *     "timeZone": "America/New_York",
 *     "due": { "weekday": "Sun", "time": "23:59" },   standard module due day/time
 *     "lastModule": { "weekday": "Fri" },            last module due day (optional)
 *     "breaks": [ { "weekStart": "2027-03-29", "label": "Spring break" } ],   weeks with no module
 *     "holidays": [ { "date": "2027-01-18", "label": "MLK Day" } ],         flagged, not moved
 *     "moduleDue": { "15": "2027-04-23" }                                   one-off overrides (optional)
 *   }
 *
 * Re-dating keeps each item's place in its module: an item due one day after
 * its module's due day (e.g. Monday after a Sunday) stays one day after in the
 * new term, at the same Eastern wall-clock time. That's what a hand move does,
 * and it stays right across daylight-saving changes.
 */
(function (root, factory) {
    const lib = factory();
    if (typeof module === 'object' && module.exports) module.exports = lib;
    else root.TermCalendar = lib;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    const WD_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const DAY = 86400000;

    // ─── plain dates (YYYY-MM-DD, no time zone) ──────────────────────────────
    const isoToUtcDay = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const utcDayToIso = ms => new Date(ms).toISOString().slice(0, 10);
    const addDays = (iso, n) => utcDayToIso(isoToUtcDay(iso) + n * DAY);
    const diffDays = (a, b) => Math.round((isoToUtcDay(a) - isoToUtcDay(b)) / DAY);
    const weekdayName = iso => WD_NAMES[new Date(isoToUtcDay(iso)).getUTCDay()];

    // ─── time zones ──────────────────────────────────────────────────────────
    const fmtCache = {};
    function parts(ms, tz) {
        const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        }));
        const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
        return { date: `${p.year}-${p.month}-${p.day}`, h: +p.hour, m: +p.minute, s: +p.second, ms: ((ms % 1000) + 1000) % 1000 };
    }
    /** UTC instant (ISO string) -> wall clock in tz: { date, h, m, s, ms } */
    function toZoned(isoUtc, tz) { return parts(Date.parse(isoUtc), tz); }
    /** Wall clock in tz -> UTC ISO string. */
    function fromZoned(date, h, m, s, ms, tz) {
        const wall = isoToUtcDay(date) + ((h * 60 + m) * 60 + s) * 1000 + (ms || 0);
        let guess = wall;
        for (let i = 0; i < 3; i++) {
            const p = parts(guess, tz);
            const asUtc = isoToUtcDay(p.date) + ((p.h * 60 + p.m) * 60 + p.s) * 1000 + p.ms;
            const off = asUtc - guess;
            const next = wall - off;
            if (next === guess) break;
            guess = next;
        }
        return new Date(guess).toISOString();
    }
    const pad = n => String(n).padStart(2, '0');
    function fmtZoned(isoUtc, tz) {
        if (!isoUtc) return '';
        const p = toZoned(isoUtc, tz);
        const h12 = p.h % 12 || 12;
        return `${weekdayName(p.date)} ${p.date} ${h12}:${pad(p.m)} ${p.h < 12 ? 'AM' : 'PM'}`;
    }

    // ─── calendar ────────────────────────────────────────────────────────────
    function checkTerm(t) {
        const errs = [];
        if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t.start || '')) errs.push('start (YYYY-MM-DD) is missing');
        else if (weekdayName(t.start) !== 'Mon') errs.push(`start ${t.start} is a ${weekdayName(t.start)}, expected the Monday of week 1`);
        if (!(t.modules > 0)) errs.push('modules is missing');
        if (!WD.hasOwnProperty(t.due?.weekday)) errs.push('due.weekday must be Mon..Sun');
        return errs;
    }

    /** Due date (YYYY-MM-DD) of module n in term t. */
    function moduleDue(t, n) {
        if (t.moduleDue && t.moduleDue[n]) return t.moduleDue[n];
        const breaks = new Set((t.breaks || []).map(b => b.weekStart));
        let week = t.start, count = 0, guard = 0;
        for (;;) {
            if (guard++ > 200) throw new Error('calendar loop');
            if (!breaks.has(week)) { count++; if (count === n) break; }
            week = addDays(week, 7);
        }
        const wd = n === t.modules && t.lastModule?.weekday ? t.lastModule.weekday : t.due.weekday;
        return addDays(week, WD[wd]);
    }

    /** All module due dates: [{ module, date, weekday }] */
    function moduleTable(t) {
        const out = [];
        for (let n = 1; n <= t.modules; n++) { const d = moduleDue(t, n); out.push({ module: n, date: d, weekday: weekdayName(d) }); }
        return out;
    }

    /** Which term (from a list) a set of UTC due dates belongs to: the one holding most of them. */
    function detectTerm(terms, dueIsos) {
        let best = null, bestN = 0;
        for (const t of terms) {
            const tz = t.timeZone || 'America/New_York';
            const lo = addDays(t.start, -7), hi = addDays(t.end || moduleDue(t, t.modules), 7);
            const n = dueIsos.filter(d => { const z = toZoned(d, tz).date; return z >= lo && z <= hi; }).length;
            if (n > bestN) { best = t; bestN = n; }
        }
        return best;
    }

    const moduleOf = name => { const m = String(name || '').match(/\bModule\s*0*(\d{1,2})\b/i); return m ? Number(m[1]) : null; };

    /**
     * items: [{ id, name, module?, due (UTC ISO or null) }]
     * returns rows: { ...item, module, oldLocal, offset, newDue, status, note }
     *   status: move | keep | check
     */
    /** Module whose due day is nearest a date (within maxDays), or null. */
    function nearestModule(t, date, maxDays = 1) {
        let best = null;
        for (let n = 1; n <= t.modules; n++) {
            // The last module can be due early (e.g. Friday); its week's regular due day counts too.
            const regular = n === t.modules && t.lastModule?.weekday ? addDays(moduleDue(t, n), (WD[t.due.weekday] - WD[t.lastModule.weekday] + 7) % 7) : null;
            const d = Math.min(Math.abs(diffDays(date, moduleDue(t, n))), regular ? Math.abs(diffDays(date, regular)) : Infinity);
            if (d <= maxDays && (!best || d < best.d)) best = { n, d };
        }
        return best ? best.n : null;
    }

    /**
     * Whole-course shift in weeks: when most module items sit the same whole
     * number of weeks off the calendar (a course that starts a week late),
     * that shift is kept as the course's own pattern instead of flagging each item.
     */
    function weekShift(items, from) {
        const tz = from.timeZone || 'America/New_York';
        const shifts = [];
        for (const it of items) {
            const m = it.module ?? moduleOf(it.name);
            if (!it.due || !m || m > from.modules) continue;
            shifts.push(Math.round(diffDays(toZoned(it.due, tz).date, moduleDue(from, m)) / 7));
        }
        if (shifts.length < 4) return 0;
        const count = {};
        shifts.forEach(w => { count[w] = (count[w] || 0) + 1; });
        const [w, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
        return Number(w) !== 0 && n / shifts.length >= 0.6 ? Number(w) : 0;
    }

    function redate(items, from, to, opts = {}) {
        const tzFrom = from.timeZone || 'America/New_York', tzTo = to.timeZone || 'America/New_York';
        const holidays = new Map((to.holidays || []).map(h => [h.date, h.label]));
        const placeholderAfter = addDays(from.end || moduleDue(from, from.modules), 365);
        const afterTerm = addDays(from.end || moduleDue(from, from.modules), 30);
        const shift = opts.weekShift ?? weekShift(items, from);
        const rows = items.map(it => {
            const row = { ...it, module: it.module ?? moduleOf(it.name), newDue: it.due || null, offset: null, status: 'keep', note: '' };
            if (!it.due) { row.note = 'no due date'; return row; }
            const z = toZoned(it.due, tzFrom);
            row.oldLocal = z.date;
            if (z.date > placeholderAfter) { row.note = 'far-future placeholder, kept'; return row; }
            let fromDate = false;
            if (!row.module) {
                if (z.date > afterTerm) { row.note = 'after the term (placeholder?), kept'; return row; }
                row.module = nearestModule(from, addDays(z.date, -7 * shift));
                if (!row.module) { row.status = 'check'; row.note = 'no module number in the title and not near a module due day: not moved'; return row; }
                fromDate = true;
            }
            if (row.module > from.modules || row.module > to.modules) { row.status = 'check'; row.note = `module ${row.module} is outside the term's ${Math.min(from.modules, to.modules)} modules: not moved`; return row; }
            row.offset = diffDays(z.date, moduleDue(from, row.module)) - 7 * shift;
            const date = addDays(moduleDue(to, row.module), row.offset + 7 * shift);
            let [h, m, s, ms] = [z.h, z.m, z.s, z.ms];
            if (opts.time) { [h, m] = opts.time.split(':').map(Number); s = 0; ms = 0; }
            row.newDue = fromZoned(date, h, m, s, ms, tzTo);
            row.status = Date.parse(row.newDue) === Date.parse(it.due) ? 'keep' : 'move';
            const notes = fromDate ? [`module ${row.module} taken from its date`] : [];
            if (Math.abs(row.offset) > 6) { row.status = 'check'; notes.push(`due ${row.offset} days from its module's due day in ${from.code}: check the module number`); }
            if (holidays.has(date)) notes.push(`lands on ${holidays.get(date)}`);
            row.note = notes.join('; ');
            return row;
        });
        rows.weekShift = shift;
        // Share of module items far from their module's due day: high means the
        // course runs on its own schedule, not the term calendar.
        const placed = rows.filter(r => r.offset != null);
        rows.offCalendar = placed.length ? placed.filter(r => Math.abs(r.offset) > 6).length / placed.length : 0;
        return rows;
    }

    return { WD_NAMES, addDays, diffDays, weekdayName, toZoned, fromZoned, fmtZoned, checkTerm, moduleDue, moduleTable, detectTerm, moduleOf, nearestModule, weekShift, redate };
});
