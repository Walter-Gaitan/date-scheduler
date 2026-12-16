#!/usr/bin/env node
// Preview new-term due dates for Blackboard course sections. PREVIEW ONLY:
// it reads Blackboard and writes files under out/; it never changes a course.
//
//   node cli/redate.mjs NC621.91.2027W.SD
//   node cli/redate.mjs NC621.91.2027W.SD BIO400.91.2027W.NY --to 2027W
//   node cli/redate.mjs --list sections.txt                 (one course ID per line)
//   node cli/redate.mjs NC621.91.2027W.SD --source NC621.91.2026W.SD
//   node cli/redate.mjs --term 2027W [--match NC621|BIO]     (every section in a term)
//   node cli/redate.mjs --input dates.json --from 2026W --to 2027W   (offline)
//
// For each section: reads its gradebook due dates, works out the old term
// (the term most dates fall in) and the new term (the section's own term),
// moves every "Module N" item to module N of the new term's calendar
// (terms/<code>.json), keeping its day offset and Eastern time, and writes:
//   out/<section>_<term>.md         preview diff (old -> new, and what's there now)
//   out/<section>_<term>.csv        the same for Excel
//   out/<section>_<term>.plan.json  the changes, for a future apply step
//
// --source <section> takes the old dates from another section (e.g. last
// term's) and compares them with the target's current dates.
// --time 23:59 forces one due time instead of keeping each item's.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openTab, findCourse, getTerm, gradebookDates, listTerms, termCourses } from './chrome.mjs';

const require = createRequire(import.meta.url);
const TC = require('../term-calendar.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

// ---------- args ----------
const args = { _: [] };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true; }
  else args._.push(a);
}
if (args.list) args._.push(...fs.readFileSync(args.list, 'utf8').split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).filter(Boolean));

// ---------- terms ----------
const TERMS_DIR = path.join(ROOT, 'terms');
const terms = fs.readdirSync(TERMS_DIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(TERMS_DIR, f), 'utf8')));
const termByCode = code => {
  const t = terms.find(x => x.code.toUpperCase() === String(code).toUpperCase());
  if (!t) throw new Error(`No calendar for term ${code}. Run: node cli/terms.mjs sync   (then check terms/${code}.json)`);
  const errs = TC.checkTerm(t);
  if (errs.length) throw new Error(`terms/${t.code}.json: ${errs.join('; ')}`);
  return t;
};
const termFromCourseId = id => (String(id).match(/\.(\d{4}[WSFU])\b/i) || [])[1] || null;

// ---------- output ----------
const TZ = 'America/New_York';
const f = iso => iso ? TC.fmtZoned(iso, TZ) : '—';
const csvCell = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');

function report({ label, from, to, rows, compare, shift, off }) {
  const changes = rows.filter(r => r.action === 'change');
  const right = rows.filter(r => r.action === 'already right');
  const check = rows.filter(r => r.action === 'check');
  const L = [`# Due date preview: ${label}`, '',
    `**Preview only. Nothing was changed in Blackboard.**`, '',
    `- Old term: ${from.code} (${from.name}). New term: ${to.code} (${to.name}).`,
    `- New module due dates: ${(m => `M1 ${m[0].weekday} ${m[0].date} to M${m.length} ${m[m.length - 1].weekday} ${m[m.length - 1].date}`)(TC.moduleTable(to))}${to.breaks?.length ? `; breaks: ${to.breaks.map(b => `${b.label || 'break'} week of ${b.weekStart}`).join(', ')}` : ''}.`,
    ...(shift ? [`- This course runs ${Math.abs(shift)} week${Math.abs(shift) > 1 ? 's' : ''} ${shift > 0 ? 'later' : 'earlier'} than the term calendar (most items are). That pattern is kept in the new term; check it's intended.`] : []),
    ...(off >= 0.3 ? [`- **This course doesn't follow the term calendar** (${Math.round(off * 100)}% of its module items are more than 6 days from their module's due day). Its offsets are kept in the new term, but check the whole schedule by hand.`] : []),
    `- ${changes.length} to change, ${right.length} already right, ${check.length} to check by hand, ${rows.length - changes.length - right.length - check.length} with no date to move.`, '',
    '| Item | Old due (ET) | New due (ET) |' + (compare ? ' Now in course (ET) |' : '') + ' Result |',
    '|---|---|---|' + (compare ? '---|' : '') + '---|'];
  for (const r of rows) {
    const result = [r.action, r.note].filter(Boolean).join(': ');
    L.push(`| ${r.name.replace(/\|/g, '\\|')} | ${f(r.due)} | ${f(r.newDue)} |` + (compare ? ` ${f(r.current)} |` : '') + ` ${result} |`);
  }
  L.push('', '## Not covered', '',
    '- Discussion second due dates (replies) and item availability/release dates: they are not in the gradebook. Check them in each discussion\'s settings.',
    '- Items with no "Module N" in their title are listed as "check" and left alone.', '');
  return L.join('\n');
}

function writeOut(base, md, rows, meta) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${base}.md`), md);
  const head = ['item', 'module', 'old_due_et', 'new_due_et', 'now_in_course_et', 'result', 'note', 'column_id', 'new_due_utc'];
  fs.writeFileSync(path.join(OUT, `${base}.csv`), [head.join(','), ...rows.map(r => [r.name, r.module, f(r.due), f(r.newDue), f(r.current), r.action, r.note, r.id, r.newDue].map(csvCell).join(','))].join('\n'));
  fs.writeFileSync(path.join(OUT, `${base}.plan.json`), JSON.stringify({ ...meta, preview: true, createdAt: new Date().toISOString(),
    changes: rows.filter(r => r.action === 'change').map(r => ({ columnId: r.id, item: r.name, from: r.current ?? r.due, to: r.newDue })) }, null, 2));
}

// Match source rows to target columns: same column ID, else same title.
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
function classify(rows, target) {
  return rows.map(r => {
    const t = target ? (target.find(c => c.id === r.id) || target.find(c => norm(c.name) === norm(r.name))) : null;
    const current = target ? (t?.due ?? null) : r.due;
    const out = { ...r, id: t?.id ?? r.id, current };
    if (target && !t) { out.action = 'check'; out.note = 'no column with this title in the target section'; return out; }
    if (r.status === 'check') { out.action = 'check'; return out; }
    if (!r.newDue || r.note === 'far-future placeholder, kept') { out.action = r.note === 'far-future placeholder, kept' ? 'keep' : 'no date'; return out; }
    out.action = r.newDue === current ? 'already right' : 'change';
    return out;
  });
}

// ---------- main ----------
const summary = [];
if (args.input) {
  const data = JSON.parse(fs.readFileSync(args.input, 'utf8'));
  const items = data.items || data;
  const from = termByCode(args.from || TC.detectTerm(terms, items.map(i => i.due).filter(Boolean))?.code);
  const to = termByCode(args.to);
  const rows = classify(TC.redate(items, from, to, { time: args.time }), null);
  const base = `${path.basename(args.input, '.json')}_${to.code}`;
  writeOut(base, report({ label: args.input, from, to, rows, compare: false }), rows, { source: args.input, from: from.code, to: to.code });
  summary.push({ label: args.input, rows, file: path.join(OUT, `${base}.md`) });
} else {
  if (!args._.length && !args.term) { console.log('Usage: node cli/redate.mjs <section course ID> [...] [--to 2027W] [--from 2026W] [--source <section>] [--list file] [--time 23:59]'); process.exit(2); }
  const tab = await openTab();
  try {
    if (args.term) {
      const t = (await listTerms(tab)).find(x => String(x.code).toUpperCase() === String(args.term).toUpperCase());
      if (!t) throw new Error(`Blackboard has no term ${args.term}`);
      const re = args.match ? new RegExp(args.match, 'i') : null;
      const secs = (await termCourses(tab, t.id)).filter(c => !re || re.test(c.courseId));
      console.log(`${secs.length} sections in ${t.code}${re ? ` matching /${args.match}/` : ''}.`);
      args._.push(...secs.map(c => c.courseId));
    }
    for (const q of args._) {
      // TDAC live sections are due on their class day (see index.html), not on the term calendar.
      if (/^[A-Z]{2,5}\d{3,4}[A-Z]?\.\d{1,3}T\b/i.test(q) && !args['include-tdac']) { summary.push({ label: q, skipped: 'TDAC live section: due dates follow its class day; use the scheduler page (index.html) with the TDAC schedule' }); continue; }
      try {
        const course = await findCourse(tab, q);
        if (!course) throw new Error('not found in Blackboard (use the exact course ID, e.g. NC621.91.2027W.SD)');
        const target = await gradebookDates(tab, course.id);
        const termRec = await getTerm(tab, course.termId).catch(() => null);
        const to = termByCode(args.to || termRec?.code || termFromCourseId(course.courseId));
        let sourceCols = target, compare = false, sourceLabel = course.courseId;
        if (args.source) {
          const src = await findCourse(tab, args.source);
          if (!src) throw new Error(`source ${args.source} not found`);
          sourceCols = await gradebookDates(tab, src.id);
          compare = true; sourceLabel = src.courseId;
        }
        if (!args.from && !sourceCols.some(c => c.due)) { summary.push({ label: course.courseId, skipped: 'no due dates in the gradebook' }); continue; }
        const fromCode = args.from || TC.detectTerm(terms, sourceCols.map(c => c.due).filter(Boolean))?.code;
        if (!fromCode) throw new Error('could not tell which term the current dates belong to; pass --from');
        const from = termByCode(fromCode);
        const red = TC.redate(sourceCols, from, to, { time: args.time });
        const rows = classify(red, compare ? target : null);
        const base = `${course.courseId}_${to.code}`.replace(/[^\w.-]+/g, '_');
        const label = compare ? `${course.courseId} (old dates from ${sourceLabel})` : course.courseId;
        writeOut(base, report({ label, from, to, rows, compare, shift: red.weekShift, off: red.offCalendar }), rows, { section: course.courseId, courseId: course.id, source: sourceLabel, from: from.code, to: to.code });
        summary.push({ label, rows, file: path.join(OUT, `${base}.md`), from: from.code, to: to.code, shift: red.weekShift, off: red.offCalendar });
      } catch (e) { summary.push({ label: q, error: e.message }); }
    }
  } finally { await tab.close(); }
}

if (summary.length > 1) {
  const n = (s, a) => s.rows ? s.rows.filter(r => r.action === a).length : 0;
  const need = summary.filter(s => n(s, 'change') || n(s, 'check'));
  const L = [`# Due date preview: ${args.term || 'sections'}`, '', '**Preview only. Nothing was changed in Blackboard.**', '',
    `${summary.length} sections: ${need.length} need changes or a look, ${summary.filter(s => s.rows && !n(s, 'change') && !n(s, 'check')).length} already right, ${summary.filter(s => s.skipped || s.error).length} skipped or failed.`, '',
    '| Section | Old -> new term | To change | Already right | Check | Note | Preview |', '|---|---|---|---|---|---|---|',
    ...summary.map(s => s.rows
      ? `| ${s.label} | ${s.from} -> ${s.to} | ${n(s, 'change')} | ${n(s, 'already right')} | ${n(s, 'check')} | ${s.off >= 0.3 ? 'own schedule, not the term calendar' : s.shift ? `runs ${s.shift} wk off the calendar` : ''} | ${path.basename(s.file)} |`
      : `| ${s.label} | | | | | ${s.skipped || s.error} | |`), ''];
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${args.term || 'batch'}_summary.md`), L.join('\n'));
  console.log(`Summary: ${path.join('out', `${args.term || 'batch'}_summary.md`)}`);
}
console.log('\nDue date preview (nothing was changed in Blackboard)\n');
for (const s of summary) {
  if (s.error) { console.log(`  ${s.label}: ${s.error}`); continue; }
  if (s.skipped) { console.log(`  ${s.label}: skipped, ${s.skipped}`); continue; }
  const n = a => s.rows.filter(r => r.action === a).length;
  console.log(`  ${s.label}${s.from ? ` ${s.from} -> ${s.to}` : ''}: ${n('change')} to change, ${n('already right')} already right, ${n('check')} to check`);
  console.log(`    ${path.relative(process.cwd(), s.file)}`);
}
process.exit(summary.some(s => s.error) ? 1 : 0);
