/*
 * review-core.js
 * Decides which due dates need a person. Sections of the same course should
 * agree, so each item is compared with the same item in the other sections.
 * That separates a real mistake (one section differs) from a course's own
 * pattern (every section has it early or late).
 *
 * Results per item (row.action):
 *   check          a person should look (see row.note)
 *   change         the new date differs from what's in the course
 *   already right  the new date is what's in the course
 *   pattern        off its module's week, but the same in every other section
 *   confirmed      off its module's week, and listed in confirmed.json
 *   keep / no date placeholder or no due date
 * row.differs is set when the sections split with no majority: usually a time
 * each instructor sets (a live exam), so it's listed but isn't a "check".
 */
(function (root, factory) {
    const lib = factory(typeof require === 'function' ? require('./term-calendar.js') : root.TermCalendar);
    if (typeof module === 'object' && module.exports) module.exports = lib;
    else root.ReviewCore = lib;
})(typeof self !== 'undefined' ? self : this, function (TC) {
    'use strict';
    const TZ = 'America/New_York';
    const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const courseOf = section => String(section).toUpperCase().split('.')[0];
    const isCoa = name => /orientation acknowledge?ment|^coa$/i.test(String(name || '').trim());
    const OWN_SCHEDULE = 0.3; // share of items off the calendar that means the course runs its own schedule

    // Minutes matter, seconds don't: hand-set and copied times differ in seconds.
    function sameKey(iso, term) {
        if (!iso) return 'none';
        const z = TC.toZoned(iso, TZ);
        if (z.date > TC.addDays(term.end || TC.moduleDue(term, term.modules), 365)) return 'placeholder';
        return `${z.date} ${z.h}:${z.m}`;
    }
    const show = (iso, term) => { const k = sameKey(iso, term); return k === 'none' ? 'no due date' : k === 'placeholder' ? `a placeholder (${TC.toZoned(iso, TZ).date.slice(0, 4)})` : TC.fmtZoned(iso, TZ); };

    // Same title twice in a section: pair first with first, second with second.
    function withKeys(rows) {
        const seen = {};
        return rows.map(r => { const n = norm(r.name); seen[n] = (seen[n] || 0) + 1; return { ...r, key: `${n}#${seen[n]}` }; });
    }

    function isConfirmed(list, section, row, term) {
        return (list || []).find(c => [courseOf(section), String(section).toUpperCase()].includes(String(c.course).toUpperCase())
            && norm(c.item) === norm(row.name) && c.daysOff === row.offset && (!c.term || c.term === term.code));
    }

    /**
     * sections: [{ section, to, rows }], where rows come from TC.redate() and have
     * `action` set for the move itself. All sections must be going to the same term.
     * Returns the sections with final actions and notes, plus `ownSchedule`.
     */
    function review(sections, { confirmed = [] } = {}) {
        const secs = sections.map(s => ({ ...s, rows: withKeys(s.rows) }));
        const byCourse = {};
        for (const s of secs) (byCourse[`${courseOf(s.section)}|${s.to.code}`] ||= []).push(s);
        for (const group of Object.values(byCourse)) {
            const values = {}; // item key -> [{ section, k, iso }]
            for (const s of group) for (const r of s.rows) (values[r.key] ||= []).push({ section: s.section, k: sameKey(r.newDue, s.to), iso: r.newDue });
            for (const s of group) {
                s.ownSchedule = (s.off || 0) >= OWN_SCHEDULE;
                s.siblings = group.length - 1;
                s.rows = s.rows.map(r => {
                    const v = values[r.key], mine = sameKey(r.newDue, s.to);
                    const count = {};
                    v.forEach(x => { count[x.k] = (count[x.k] || 0) + 1; });
                    const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
                    const others = v.filter(x => x.section !== s.section);
                    if (isCoa(r.name) && mine !== 'none') return { ...r, action: 'check', note: 'the COA should have no due date' };
                    if (others.length) {
                        if (top[1] > v.length / 2) {
                            if (mine !== top[0]) return { ...r, action: 'check', note: `${top[1]} other section${top[1] > 1 ? 's have' : ' has'} ${show(v.find(x => x.k === top[0]).iso, s.to)}` };
                            // Agrees with the others. Off the calendar here means it's the course's pattern.
                            if (r.offCalendar) return { ...r, action: 'pattern', note: `${Math.abs(r.offset)} days ${r.offset < 0 ? 'before' : 'after'} its module's due day, the same in ${top[1] === v.length ? 'all ' : ''}${top[1]} sections` };
                            return r;
                        } else {
                            const split = v.map(x => `${x.section.split('.')[1]} ${show(x.iso, s.to)}`).join(', ');
                            const leftover = mine === 'placeholder' && v.some(x => !['none', 'placeholder'].includes(x.k));
                            if (!r.offCalendar && !leftover) return { ...r, differs: split, note: `sections differ: ${split}` };
                            return { ...r, action: 'check', note: `${leftover ? 'still a placeholder' : `${Math.abs(r.offset)} days ${r.offset < 0 ? 'before' : 'after'} its module's due day`}; sections differ: ${split}` };
                        }
                    }
                    if (r.offCalendar) {
                        const c = isConfirmed(confirmed, s.section, r, s.to);
                        if (c) return { ...r, action: 'confirmed', note: `${Math.abs(r.offset)} days ${r.offset < 0 ? 'before' : 'after'} its module's due day; ${c.why || 'confirmed'}` };
                        return { ...r, action: 'check', note: `${Math.abs(r.offset)} days ${r.offset < 0 ? 'before' : 'after'} its module's due day${s.siblings ? '' : ', and no other section to compare with'}` };
                    }
                    return r;
                });
            }
        }
        return secs;
    }
    return { TZ, norm, courseOf, isCoa, sameKey, review };
});
