/*
 * scheduler-core.js
 * Shared parsing + date engine for the Blackboard Scheduler and Validator.
 * Works in the browser (window.SchedulerCore) and in Node (module.exports) for testing.
 *
 * Dates are handled as ISO strings "YYYY-MM-DD" in local time to avoid UTC/DST drift.
 * Times are handled as minutes since midnight (e.g. 4:30 PM -> 990).
 */
(function (root, factory) {
    const core = factory();
    if (typeof module === 'object' && module.exports) module.exports = core;
    else root.SchedulerCore = core;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    // Section codes like WS800.61T, IPM800.52, CA500.51T
    const SECTION_CODE_RE = /^[A-Z]{2,5}\d{3,4}\.\d{1,3}[A-Z]{0,2}$/;
    // MM/DD/YY, MM-DD-YY, MM/DD/YYYY (no digit right before or after)
    const DATE_RE_SRC = '(?<!\\d)(\\d{1,2})[\\/\\-](\\d{1,2})[\\/\\-](\\d{4}|\\d{2})(?!\\d)';
    const TIME_RE_SRC = '(?<!\\d)(\\d{1,2}):(\\d{2})\\s*([AaPp])\\.?\\s*[Mm]\\.?';

    // ─── Date helpers ────────────────────────────────────────────────────────

    function pad2(n) { return String(n).padStart(2, '0'); }

    function toIso(y, m, d) {
        y = Number(y); m = Number(m); d = Number(d);
        if (y < 100) y += 2000;
        if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
        const dt = new Date(y, m - 1, d);
        if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null; // e.g. 02/30
        return `${y}-${pad2(m)}-${pad2(d)}`;
    }

    function isoToDate(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, m - 1, d);
    }

    function dateToIso(dt) {
        return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    }

    function addDays(iso, n) {
        const dt = isoToDate(iso);
        dt.setDate(dt.getDate() + n);
        return dateToIso(dt);
    }

    function weekday(iso) { return isoToDate(iso).getDay(); }

    function todayIso() { return dateToIso(new Date()); }

    /** All dates found in a string, as ISO, in order of appearance (duplicates kept). */
    function findDates(text) {
        const out = [];
        if (!text) return out;
        const re = new RegExp(DATE_RE_SRC, 'g');
        let m;
        while ((m = re.exec(text)) !== null) {
            const iso = toIso(m[3], m[1], m[2]);
            if (iso) out.push({ iso, index: m.index, length: m[0].length });
        }
        return out;
    }

    /** Parse a single date typed by the user. Accepts YYYY-MM-DD too. */
    function parseAnyDate(text) {
        if (!text) return null;
        const t = text.trim();
        const isoMatch = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (isoMatch) return toIso(isoMatch[1], isoMatch[2], isoMatch[3]);
        const found = findDates(t);
        return found.length ? found[0].iso : null;
    }

    /** "MM/DD/YY" */
    function fmtShort(iso) {
        const [y, m, d] = iso.split('-');
        return `${m}/${d}/${y.slice(2)}`;
    }

    /** "MM/DD/YY Mon" */
    function fmtWithDay(iso) { return `${fmtShort(iso)} ${DAY_SHORT[weekday(iso)]}`; }

    // ─── Time helpers ────────────────────────────────────────────────────────

    function findTimes(text) {
        const out = [];
        if (!text) return out;
        const re = new RegExp(TIME_RE_SRC, 'g');
        let m;
        while ((m = re.exec(text)) !== null) {
            let h = Number(m[1]);
            const min = Number(m[2]);
            if (h < 1 || h > 12 || min > 59) continue;
            const pm = m[3].toUpperCase() === 'P';
            if (h === 12) h = 0;
            out.push({ minutes: (h + (pm ? 12 : 0)) * 60 + min, index: m.index, length: m[0].length });
        }
        return out;
    }

    function parseTimeText(text) {
        const t = findTimes(text);
        return t.length ? t[0].minutes : null;
    }

    /** "HH:MM" (input[type=time]) -> minutes */
    function hhmmToMinutes(hhmm) {
        if (!hhmm) return null;
        const [h, m] = hhmm.split(':').map(Number);
        if (isNaN(h) || isNaN(m)) return null;
        return h * 60 + m;
    }

    function minutesToHHMM(min) {
        min = ((min % 1440) + 1440) % 1440;
        return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
    }

    /** minutes -> "4:25 PM" */
    function fmtTime12(min) {
        min = ((min % 1440) + 1440) % 1440;
        let h = Math.floor(min / 60);
        const m = min % 60;
        const ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${h}:${pad2(m)} ${ampm}`;
    }

    // ─── Course record ───────────────────────────────────────────────────────

    function cleanText(s) { return (s || '').replace(/\s+/g, ' ').trim(); }

    function makeCourse(raw) {
        const skipDates = Array.from(new Set(raw.skipDates || [])).sort();
        const startTime = raw.startTime == null ? null : raw.startTime;
        const course = {
            code: raw.code,
            name: cleanText(raw.name),
            dayLabel: cleanText(raw.dayLabel),
            startDate: raw.startDate,
            endDate: raw.endDate || null,
            skipDates,
            startTime,
            endTime: raw.endTime == null ? null : raw.endTime,
            faculty: cleanText(raw.faculty),
            moduleCount: raw.moduleCount || null,
        };
        course.async = startTime == null || /async/i.test(course.dayLabel);
        course.classDay = DAY_LONG[weekday(course.startDate)];
        return course;
    }

    /**
     * Default due rule for a course.
     * TDAC live sections: due on the class day, 5 minutes before class starts.
     * Asynchronous (no class time): Sunday 11:59 PM.
     */
    function defaultDueRule(course) {
        if (course && !course.async && course.startTime != null) {
            return { dueDay: 'class', dueTime: course.startTime - 5 };
        }
        return { dueDay: 0, dueTime: 23 * 60 + 59 };
    }

    function courseLabel(c) {
        const when = c.async ? 'Async' : `${DAY_SHORT[weekday(c.startDate)]} ${fmtTime12(c.startTime)}`;
        return `${c.code} - ${c.name} (${when})`;
    }

    // ─── DOCX (mammoth HTML) parsing ─────────────────────────────────────────

    const HEADER_KEYS = [
        ['code', /course\s*(no|num|#|code)/i],
        ['startDate', /start\s*date/i],
        ['endDate', /end\s*date/i],
        ['skip', /skip|no[\s-]*class|holiday/i],
        ['startTime', /start\s*time/i],
        ['endTime', /end\s*time/i],
        ['faculty', /faculty|instructor/i],
        ['moduleCount', /^#?\s*(modules?|weeks?)$/i],
        ['day', /^day$/i],
        ['name', /^course(\s*(name|title))?$/i],
    ];

    function cellText(cell) {
        // mammoth puts each paragraph in its own <p>; join them with a space so
        // "Week 3: 01/19/26" + "Week 7: 02/16/26" don't run together
        const ps = cell.querySelectorAll('p');
        if (ps.length) return cleanText(Array.from(ps).map(p => p.textContent).join(' '));
        return cleanText(cell.textContent);
    }

    function mapHeader(texts) {
        const map = {};
        texts.forEach((t, i) => {
            for (const [key, re] of HEADER_KEYS) {
                if (map[key] == null && re.test(t)) { map[key] = i; break; }
            }
        });
        return map;
    }

    function parseDocxHtml(html, DOMParserImpl) {
        const Parser = DOMParserImpl || DOMParser;
        const doc = new Parser().parseFromString(html, 'text/html');
        let best = [];
        for (const table of doc.querySelectorAll('table')) {
            const courses = parseHtmlTable(table);
            if (courses.length > best.length) best = courses;
        }
        return best;
    }

    function parseHtmlTable(table) {
        const rows = Array.from(table.querySelectorAll('tr'));
        let headerIdx = -1, map = null, width = 0;
        for (let i = 0; i < Math.min(rows.length, 5); i++) {
            const texts = Array.from(rows[i].querySelectorAll('td,th')).map(cellText);
            const m = mapHeader(texts);
            if (m.code != null && m.startDate != null) { headerIdx = i; map = m; width = texts.length; break; }
        }
        if (!map) return [];

        const courses = [];
        let currentDay = '';
        for (let r = headerIdx + 1; r < rows.length; r++) {
            const cells = Array.from(rows[r].querySelectorAll('td,th')).map(cellText);
            if (cells.length < 3) continue;
            // Rows under a merged "Day" cell are missing the leading cell(s)
            const offset = Math.max(0, width - cells.length);
            const get = key => {
                if (map[key] == null) return '';
                const i = map[key] - offset;
                return i >= 0 && i < cells.length ? cells[i] : '';
            };
            if (map.day != null && map.day - offset >= 0 && get('day')) currentDay = get('day');

            const code = get('code').replace(/\s+/g, '');
            if (!SECTION_CODE_RE.test(code) && !/^[A-Z]{2,5}\d{3,4}\b/.test(code)) continue;

            const start = findDates(get('startDate'))[0];
            if (!start) continue;
            const end = findDates(get('endDate'))[0];
            const skipDates = findDates(get('skip')).map(d => d.iso);
            const mc = parseInt(get('moduleCount'), 10);

            courses.push(makeCourse({
                code,
                name: get('name'),
                dayLabel: currentDay,
                startDate: start.iso,
                endDate: end ? end.iso : null,
                skipDates,
                startTime: parseTimeText(get('startTime')),
                endTime: parseTimeText(get('endTime')),
                faculty: get('faculty'),
                moduleCount: mc > 0 && mc <= 52 ? mc : null,
            }));
        }
        return dedupe(courses);
    }

    function dedupe(courses) {
        const seen = new Set();
        return courses.filter(c => (seen.has(c.code) ? false : (seen.add(c.code), true)));
    }

    // ─── PDF parsing ─────────────────────────────────────────────────────────
    /**
     * pages: array of pages, each an array of { str, x, y, w } (PDF.js text items,
     * x/y from transform[4]/[5], w = item.width).
     *
     * The TDACM PDF is a table where multi-line cells (Skip Week, long course names)
     * are printed on separate baselines above/below the course row, and the Day label
     * is vertically centered across its group. So we:
     *   1. rebuild cells per baseline,
     *   2. use each section code as a row anchor,
     *   3. attach every nearby cell to its closest anchor by Y.
     */
    function parsePdfPages(pages) {
        const courses = [];
        for (const items of pages) courses.push(...parsePdfPage(items));
        return dedupe(courses);
    }

    function buildLines(items) {
        const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
        const lines = [];
        for (const it of sorted) {
            const line = lines.length ? lines[lines.length - 1] : null;
            if (line && Math.abs(line.y - it.y) <= 2) line.items.push(it);
            else lines.push({ y: it.y, items: [it] });
        }
        // merge items into cells
        for (const line of lines) {
            line.items.sort((a, b) => a.x - b.x);
            const cells = [];
            let cur = null, prevEnd = null;
            const close = () => { if (cur && cur.text.trim()) { cur.text = cleanText(cur.text); cells.push(cur); } cur = null; };
            for (const it of line.items) {
                const w = it.w > 0 ? it.w : it.str.length * 4;
                if (!it.str.trim()) {
                    // A narrow blank right after text is a word space; anything else is a column gap
                    const gap = prevEnd == null ? Infinity : it.x - prevEnd;
                    if (cur && w <= 6 && gap <= 3) { cur.text += ' '; prevEnd = it.x + w; }
                    else { close(); prevEnd = null; }
                    continue;
                }
                const gap = prevEnd == null ? Infinity : it.x - prevEnd;
                if (cur && gap <= 3) {
                    cur.text += it.str;
                    cur.xEnd = it.x + w;
                } else {
                    close();
                    cur = { text: it.str, x: it.x, xEnd: it.x + w, y: line.y };
                }
                prevEnd = it.x + w;
            }
            close();
            line.cells = cells;
        }
        return lines;
    }

    function parsePdfPage(items) {
        const lines = buildLines(items);
        const anchors = [];
        for (const line of lines) {
            for (const cell of line.cells) {
                const code = cell.text.replace(/\s+/g, '');
                if (SECTION_CODE_RE.test(code)) { anchors.push({ code, cell, line, band: [] }); break; }
            }
        }
        if (!anchors.length) return [];

        const MAX_DY = 14;
        for (const line of lines) {
            let best = null, bestDy = Infinity;
            for (const a of anchors) {
                const dy = Math.abs(a.line.y - line.y);
                if (dy < bestDy) { bestDy = dy; best = a; }
            }
            if (best && bestDy <= MAX_DY) {
                for (const cell of line.cells) best.band.push({ ...cell, onAnchor: line === best.line });
            }
        }

        const courses = [];
        for (const a of anchors) {
            const codeX = a.cell.x;
            const codeEnd = a.cell.xEnd;
            const anchorCells = a.band.filter(c => c.onAnchor && c.x > codeX + 1);

            // Dates on the anchor line: "Wk:" / "Week" cells are skips, the rest are Start then End
            const plainDates = [];
            const skipDates = [];
            for (const c of anchorCells) {
                const ds = findDates(c.text);
                if (!ds.length) continue;
                if (/wk|week|skip/i.test(c.text)) skipDates.push(...ds.map(d => d.iso));
                else ds.forEach(d => plainDates.push({ iso: d.iso, x: c.x }));
            }
            // Dates on other lines of the band are multi-line Skip Week entries
            for (const c of a.band) {
                if (c.onAnchor || c.x < codeX) continue;
                findDates(c.text).forEach(d => skipDates.push(d.iso));
            }
            if (!plainDates.length) continue;
            const startDate = plainDates[0].iso;
            const endDate = plainDates[1] ? plainDates[1].iso : null;
            plainDates.slice(2).forEach(d => skipDates.push(d.iso));
            const startDateX = plainDates[0].x;

            // Course name: text between the code and the Start Date column, possibly on several lines
            const name = a.band
                .filter(c => c.x >= codeEnd - 1 && c.x < startDateX && !findDates(c.text).length)
                .sort((p, q) => q.y - p.y || p.x - q.x)
                .map(c => c.text).join(' ');

            const timeCells = anchorCells.filter(c => findTimes(c.text).length);
            const times = timeCells.flatMap(c => findTimes(c.text).map(t => t.minutes));
            const lastDataX = timeCells.length ? timeCells[timeCells.length - 1].x
                : (plainDates.length ? plainDates[plainDates.length - 1].x : codeX);
            const faculty = anchorCells
                .filter(c => c.x > lastDataX && !findDates(c.text).length && !findTimes(c.text).length && !/^none$/i.test(c.text))
                .map(c => c.text).join(' ');

            // Day label: the closest day-column cell on the page (left of the code), only used for "Asynchronous"
            let dayLabel = '';
            const dayCells = lines.flatMap(l => l.cells)
                .filter(c => c.x < codeX - 1 && /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*$|async/i.test(c.text));
            let bestDy = Infinity;
            for (const c of dayCells) {
                const dy = Math.abs(c.y - a.line.y);
                if (dy < bestDy && dy < 40) { bestDy = dy; dayLabel = c.text; }
            }

            courses.push(makeCourse({
                code: a.code, name, dayLabel, startDate, endDate, skipDates,
                startTime: times.length ? times[0] : null,
                endTime: times.length > 1 ? times[1] : null,
                faculty,
            }));
        }
        return courses;
    }

    // ─── Schedule engine ─────────────────────────────────────────────────────

    /** Number of class meetings between start and end (inclusive), excluding skip dates. */
    function countModules(startDate, endDate, skipDates) {
        if (!startDate || !endDate || endDate < startDate) return null;
        const skips = new Set(skipDates || []);
        let n = 0;
        for (let d = startDate; d <= endDate; d = addDays(d, 7)) if (!skips.has(d)) n++;
        return n;
    }

    function dueDateFor(classDate, dueDay) {
        if (dueDay === 'class' || dueDay == null) return classDate;
        const diff = (Number(dueDay) - weekday(classDate) + 7) % 7;
        return addDays(classDate, diff);
    }

    /**
     * opts: { startDate, endDate?, moduleCount?, skipDates[], dueDay: 'class'|0..6, dueTime (minutes) }
     * returns { rows, warnings, moduleCount }
     *   rows: { type: 'module'|'skip', module, classDate, dueDate, replyDate, replyEstimated }
     */
    function buildSchedule(opts) {
        const warnings = [];
        const start = opts.startDate;
        if (!start) return { rows: [], warnings: ['Pick a first class date.'], moduleCount: 0 };
        const skips = new Set(opts.skipDates || []);
        const endDate = opts.endDate || null;

        let moduleCount = opts.moduleCount;
        const fromEnd = countModules(start, endDate, opts.skipDates);
        if (!moduleCount) moduleCount = fromEnd || 15;
        if (endDate && endDate < start) warnings.push(`End date ${fmtShort(endDate)} is before the first class date.`);

        const rows = [];
        let d = start, n = 1, guard = 0;
        while (n <= moduleCount && guard++ < 200) {
            if (skips.has(d)) {
                rows.push({ type: 'skip', classDate: d });
            } else {
                rows.push({ type: 'module', module: n, classDate: d, dueDate: dueDateFor(d, opts.dueDay) });
                n++;
            }
            d = addDays(d, 7);
        }

        // Discussion reply due = next module's due date. For the last module, use the next
        // non-skipped week (there is no next module, so it's flagged as estimated).
        const mods = rows.filter(r => r.type === 'module');
        mods.forEach((r, i) => {
            if (i + 1 < mods.length) {
                r.replyDate = mods[i + 1].dueDate;
                r.replyEstimated = false;
            } else {
                let nd = addDays(r.classDate, 7), g = 0;
                while (skips.has(nd) && g++ < 52) nd = addDays(nd, 7);
                r.replyDate = dueDateFor(nd, opts.dueDay);
                r.replyEstimated = true;
            }
        });

        // Sanity checks
        const classWd = weekday(start);
        const lastClass = mods.length ? mods[mods.length - 1].classDate : start;
        for (const s of skips) {
            if (s < start || (endDate ? s > endDate : s > lastClass)) continue; // outside the course, harmless
            if (weekday(s) !== classWd) {
                warnings.push(`Skip date ${fmtWithDay(s)} isn't a ${DAY_LONG[classWd]} (the class day), so it was ignored. Check the date.`);
            }
        }
        if (endDate && lastClass > endDate) {
            warnings.push(`Module ${moduleCount} lands on ${fmtWithDay(lastClass)}, after the end date ${fmtWithDay(endDate)}.`);
        } else if (endDate && fromEnd && moduleCount < fromEnd) {
            warnings.push(`The dates between start and end allow ${fromEnd} modules, but only ${moduleCount} were generated.`);
        }
        return { rows, warnings, moduleCount };
    }

    return {
        DAY_SHORT, DAY_LONG, SECTION_CODE_RE,
        toIso, isoToDate, dateToIso, addDays, weekday, todayIso,
        findDates, parseAnyDate, fmtShort, fmtWithDay,
        findTimes, parseTimeText, hhmmToMinutes, minutesToHHMM, fmtTime12,
        makeCourse, defaultDueRule, courseLabel,
        parseDocxHtml, parsePdfPages, countModules, dueDateFor, buildSchedule,
    };
});
