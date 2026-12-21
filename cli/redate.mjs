#!/usr/bin/env node
// Preview new-term due dates for Blackboard course sections. PREVIEW ONLY:
// it reads Blackboard and writes files under out/; it never changes a course.
//
//   node cli/redate.mjs NC621.91.2027W.SD
//   node cli/redate.mjs NC621.91.2027W.SD BIO400.91.2027W.NY --to 2027W
//   node cli/redate.mjs --list sections.txt                 (one course ID per line)
//   node cli/redate.mjs NC621.91.2027W.SD --source NC621.91.2026W.SD
//   node cli/redate.mjs --term 2027W [--match NC621|BIO]     (every section in a term)
//   node cli/redate.mjs --term 2027W --saved               (use the last reading in out/, no Blackboard)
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
// A section already in its new term isn't moved, only checked. Either way, each
// item is compared with the same item in the course's other sections in that
// term (read automatically; --alone skips that). Rules: review-core.js.
//
// --open opens the result when done.
// --source <section> takes the old dates from another section (e.g. last
// term's) and compares them with the target's current dates.
// --time 23:59 forces one due time instead of keeping each item's.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { connect } from './blackboard.mjs';

const require = createRequire(import.meta.url);
const TC = require('../term-calendar.js');
const RC = require('../review-core.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

// ---------- args ----------
const args = { _: [] };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (['--saved', '--alone', '--open', '--include-tdac'].includes(a)) args[a.slice(2)] = true;
  else if (a.startsWith('--')) { const k = a.slice(2); args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true; }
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
const CONFIRMED = JSON.parse(fs.readFileSync(path.join(ROOT, 'confirmed.json'), 'utf8')).items;
const termFromCourseId = id => (String(id).match(/\.(\d{4}[WSFU])\b/i) || [])[1] || null;

// ---------- output ----------
const TZ = 'America/New_York';
const f = iso => iso ? TC.fmtZoned(iso, TZ) : '—';
const csvCell = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');

const LOOKS_RIGHT = ['already right', 'pattern', 'confirmed'];
function report({ label, from, to, rows, compare, shift, off, siblings }) {
  const same = from.code === to.code && !compare;
  const changes = rows.filter(r => r.action === 'change');
  const right = rows.filter(r => LOOKS_RIGHT.includes(r.action));
  const check = rows.filter(r => r.action === 'check');
  const L = [`# Due date preview: ${label}`, '',
    `**Preview only. Nothing was changed in Blackboard.**`, '',
    same ? `- This section is already in ${to.code} (${to.name}), so its dates were checked, not moved.` : `- Old term: ${from.code} (${from.name}). New term: ${to.code} (${to.name}).`,
    ...(siblings != null ? [siblings ? `- Compared with ${siblings} other section${siblings > 1 ? 's' : ''} of the course.` : '- No other section of this course to compare with.'] : []),
    `- New module due dates: ${(m => `M1 ${m[0].weekday} ${m[0].date} to M${m.length} ${m[m.length - 1].weekday} ${m[m.length - 1].date}`)(TC.moduleTable(to))}${to.breaks?.length ? `; breaks: ${to.breaks.map(b => `${b.label || 'break'} week of ${b.weekStart}`).join(', ')}` : ''}.`,
    ...(shift ? [`- This course runs ${Math.abs(shift)} week${Math.abs(shift) > 1 ? 's' : ''} ${shift > 0 ? 'later' : 'earlier'} than the term calendar (most items are). That pattern is kept in the new term; check it's intended.`] : []),
    ...(off >= 0.3 ? [`- **This course doesn't follow the term calendar** (${Math.round(off * 100)}% of its module items are more than 6 days from their module's due day). Its offsets are kept in the new term, but check the whole schedule by hand.`] : []),
    `- ${changes.length} to change, ${right.length} ${same ? 'look right' : 'already right'}, ${check.length} to check by hand, ${rows.length - changes.length - right.length - check.length} with no date to move.`, '',
    '| Item | Old due (ET) | New due (ET) |' + (compare ? ' Now in course (ET) |' : '') + ' Result |',
    '|---|---|---|' + (compare ? '---|' : '') + '---|'];
  for (const r of rows) {
    const result = [same && r.action === 'already right' ? 'looks right' : r.action, r.note].filter(Boolean).join(': ');
    L.push(`| ${r.name.replace(/\|/g, '\\|')} | ${f(r.due)} | ${f(r.newDue)} |` + (compare ? ` ${f(r.current)} |` : '') + ` ${result} |`);
  }
  L.push('', '## Not covered', '',
    '- Discussion second due dates (replies) and item availability/release dates: they are not in the gradebook. Check them in each discussion\'s settings.',
    '- A mistake that every section shares (for example, copied from the master shell) shows as "pattern", not "check".', '');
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
    // Off its module's week: review-core decides if that's a mistake or the course's pattern.
    out.offCalendar = r.offset != null && Math.abs(r.offset) > 6;
    if (r.status === 'check' && !out.offCalendar) { out.action = 'check'; return out; }
    if (!r.newDue || r.note === 'far-future placeholder, kept') { out.action = r.note === 'far-future placeholder, kept' ? 'keep' : 'no date'; return out; }
    out.action = current && Date.parse(r.newDue) === Date.parse(current) ? 'already right' : 'change';
    return out;
  });
}

// ---------- main ----------
const TDAC_NOTE = 'TDAC live section: due dates follow its class day; use the scheduler page (index.html) with the TDAC schedule';
const summary = [];
if (args.input) {
  const data = JSON.parse(fs.readFileSync(args.input, 'utf8'));
  const items = data.items || data;
  if (!args.to || !items.some(i => i.due)) { console.log('--input needs --to <term>, and items like { "name": "Module 1 | Quiz", "due": "2026-01-12T04:59:00Z" }.'); process.exit(2); }
  const from = termByCode(args.from || TC.detectTerm(terms, items.map(i => i.due).filter(Boolean))?.code);
  const to = termByCode(args.to);
  const red = TC.redate(items, from, to, { time: args.time });
  const [{ rows }] = RC.review([{ section: path.basename(args.input, '.json'), to, off: red.offCalendar, rows: classify(red, null) }], { confirmed: CONFIRMED });
  const base = `${path.basename(args.input, '.json')}_${to.code}`;
  writeOut(base, report({ label: args.input, from, to, rows, compare: false }), rows, { source: args.input, from: from.code, to: to.code });
  summary.push({ label: args.input, rows, file: path.join(OUT, `${base}.md`) });
} else {
  if (!args._.length && !args.term) { console.log('Usage: node cli/redate.mjs <section course ID> [...] | --term 2027W [--match NR] [--saved] [--to 2027W] [--from 2026W] [--source <section>] [--list file] [--time 23:59] [--alone] [--open]'); process.exit(2); }
  try {
    const { read, wanted } = args.saved ? readSaved() : await readBlackboard();
    finish(read, wanted);
  } catch (e) { console.log(e.message); process.exit(3); }
}

// The last reading of a term from out/*.csv, so the check can be rerun without Blackboard.
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}
function parseShown(s) { // "Sun 2027-01-17 11:59 PM" -> UTC ISO
  const m = String(s).match(/(\d{4}-\d\d-\d\d) (\d+):(\d\d) ([AP])M/);
  return m ? TC.fromZoned(m[1], (Number(m[2]) % 12) + (m[4] === 'P' ? 12 : 0), Number(m[3]), 0, 0, TZ) : null;
}
function readSaved() {
  const code = String(args.term || '').toUpperCase();
  if (!args.term || args.term === true) throw new Error('--saved needs --term, e.g. --term 2027W --saved');
  const re = args.match ? new RegExp(args.match, 'i') : null;
  const read = [];
  for (const file of fs.existsSync(OUT) ? fs.readdirSync(OUT) : []) {
    if (!file.toUpperCase().endsWith(`_${code}.CSV`)) continue;
    const section = file.slice(0, -`_${code}.csv`.length);
    if (section.split('.')[2]?.toUpperCase() !== code || (re && !re.test(section))) continue;
    const [head, ...rows] = parseCsv(fs.readFileSync(path.join(OUT, file), 'utf8'));
    const col = n => head.indexOf(n);
    read.push({ section, courseId: null, termCode: code, cols: rows.map(r => ({ id: r[col('column_id')], name: r[col('item')], due: parseShown(r[col('now_in_course_et')]) })) });
  }
  if (!read.length) throw new Error(`No saved reading of ${code} in out/. Run it without --saved first.`);
  return { read, wanted: new Set(read.map(s => s.section)) };
}

async function readBlackboard() {
  const { bb, api } = await connect();
  const read = [], done = new Set();
  const wanted = new Set();
  // TDAC live sections are due on their class day (see index.html), not on the term calendar.
  const isTdac = id => /^[A-Z]{2,5}\d{3,4}[A-Z]?\.\d{1,3}T\b/i.test(id) && !args['include-tdac'];
  try {
    const termCodes = new Map((await bb.listTerms(api)).map(t => [t.id, t.code]));
    const readOne = async (course, isWanted) => {
      if (isWanted) wanted.add(course.courseId);
      if (done.has(course.courseId)) return;
      done.add(course.courseId);
      read.push({ section: course.courseId, courseId: course.id, termCode: termCodes.get(course.termId) || termFromCourseId(course.courseId), cols: await bb.gradebookDates(api, course.id) });
    };
    const skip = (label, e) => { if (e.status === 401) throw e; summary.push({ label, error: e.message }); };
    if (args.term) {
      const id = [...termCodes].find(([, c]) => String(c).toUpperCase() === String(args.term).toUpperCase())?.[0];
      if (!id) throw new Error(`Blackboard has no term ${args.term}`);
      const re = args.match ? new RegExp(args.match, 'i') : null;
      const secs = (await bb.termCourses(api, id)).filter(c => !re || re.test(c.courseId));
      console.log(`${secs.length} sections in ${args.term}${re ? ` matching /${args.match}/` : ''}.`);
      for (const c of secs) {
        if (isTdac(c.courseId)) { summary.push({ label: c.courseId, skipped: TDAC_NOTE }); continue; }
        try { await readOne({ ...c, termId: id }, true); } catch (e) { skip(c.courseId, e); }
      }
    }
    for (const q of args._) {
      if (isTdac(q)) { summary.push({ label: q, skipped: TDAC_NOTE }); continue; }
      try {
        const course = await bb.findCourse(api, q);
        if (!course) throw new Error('not found in Blackboard (use the exact course ID, e.g. NC621.91.2027W.SD)');
        await readOne(course, true);
        if (args.source) {
          const src = await bb.findCourse(api, args.source);
          if (!src) throw new Error(`source ${args.source} not found`);
          const s = read.find(x => x.section === course.courseId);
          s.sourceLabel = src.courseId; s.sourceCols = await bb.gradebookDates(api, src.id);
        } else if (!args.alone) {
          const code = RC.courseOf(course.courseId);
          for (const c of await bb.searchCourses(api, `${code}.`))
            if (RC.courseOf(c.courseId) === code && c.termId === course.termId && !isTdac(c.courseId)) await readOne(c, false);
        }
      } catch (e) { skip(q, e); }
    }
  } finally { await api.close(); }
  return { read, wanted };
}

function finish(read, wanted) {
  const secs = [];
  const hasDates = s => s.cols.some(c => c.due);
  for (const s of read) {
    try {
      const to = termByCode(args.to || s.termCode);
      const source = s.sourceCols || s.cols;
      // A section with no usable dates still matters if its sister sections have them.
      const sisters = read.some(o => o !== s && RC.courseOf(o.section) === RC.courseOf(s.section) && o.termCode === s.termCode && hasDates(o));
      if (!args.from && !sisters && !source.some(c => c.due)) { if (wanted.has(s.section)) summary.push({ label: s.section, skipped: 'no due dates in the gradebook' }); continue; }
      const fromCode = args.from || TC.detectTerm(terms, source.map(c => c.due).filter(Boolean))?.code || (sisters ? to.code : null);
      if (!fromCode) throw new Error('could not tell which term the current dates belong to; pass --from');
      const from = termByCode(fromCode);
      const red = TC.redate(source, from, to, { time: args.time });
      secs.push({ section: s.section, courseId: s.courseId, sourceLabel: s.sourceLabel || s.section, from, to, compare: !!s.sourceCols,
        shift: red.weekShift, off: red.offCalendar, rows: classify(red, s.sourceCols ? s.cols : null) });
    } catch (e) { if (wanted.has(s.section)) summary.push({ label: s.section, error: e.message }); }
  }
  // Dates taken from another term's section are compared with that section only.
  const reviewed = [...RC.review(secs.filter(s => !s.compare), { confirmed: CONFIRMED }), ...secs.filter(s => s.compare).flatMap(s => RC.review([s], { confirmed: CONFIRMED }))];
  for (const s of reviewed.filter(x => wanted.has(x.section))) {
    // "pattern" and "confirmed" are fine as they are; when the section moves, their dates move too.
    for (const r of s.rows) if (['pattern', 'confirmed'].includes(r.action) && RC.sameKey(r.newDue, s.to) !== RC.sameKey(r.current, s.to)) r.action = 'change';
    const base = `${s.section}_${s.to.code}`.replace(/[^\w.-]+/g, '_');
    const label = s.compare ? `${s.section} (old dates from ${s.sourceLabel})` : s.section;
    if (!args.saved) writeOut(base, report({ ...s, label }), s.rows, { section: s.section, courseId: s.courseId, source: s.sourceLabel, from: s.from.code, to: s.to.code });
    summary.push({ label, rows: s.rows, file: path.join(OUT, `${base}.md`), from: s.from.code, to: s.to.code, shift: s.shift, off: s.off, own: s.ownSchedule, siblings: s.siblings });
  }
}

summary.sort((a, b) => a.label.localeCompare(b.label));
const count = (s, ...a) => s.rows ? s.rows.filter(r => a.includes(r.action)).length : 0;
// A course on its own schedule with nothing to compare gets one line, not one per item.
const ownOnly = s => s.own && !s.siblings;
let summaryFile = summary.length === 1 ? summary[0].file : null;
if (summary.length > 1 || args.term) {
  const looks = summary.filter(s => count(s, 'check') && !ownOnly(s));
  const own = summary.filter(s => ownOnly(s) && count(s, 'check'));
  const moves = summary.filter(s => count(s, 'change'));
  const left = summary.filter(s => s.skipped || s.error);
  const cell = v => String(v ?? '').replace(/\|/g, '\\|');
  const L = [`# Due dates: ${args.term || 'sections'}`, '', `**Preview only. Nothing was changed in Blackboard.**${args.saved ? ' From the last saved reading, not live.' : ''}`, '',
    `${summary.length} sections: ${looks.length} with dates to check, ${moves.length} with dates to move, ${own.length} on their own schedule, ${left.length} skipped or failed.`, ''];
  if (looks.length) {
    L.push('## Check these', '', '| Section | Item | Due now (ET) | Why |', '|---|---|---|---|');
    for (const s of looks) for (const r of s.rows.filter(x => x.action === 'check')) L.push(`| ${s.label} | ${cell(r.name)} | ${f(r.current)} | ${cell(r.note)} |`);
    L.push('');
  }
  const ownAgree = [...new Set(summary.filter(s => s.own && s.siblings && !count(s, 'check')).map(s => RC.courseOf(s.label)))];
  if (ownAgree.length) L.push('## Own schedule, same in every section', '', `${ownAgree.join(', ')}: not one module a week, but the sections agree.`, '');
  if (own.length) L.push('## Own schedule: look over once', '', 'These don\'t run one module a week and have no other section to compare with.', '', ...own.map(s => `- ${s.label} (${count(s, 'check')} items): ${path.basename(s.file)}`), '');
  const diff = {};
  for (const s of summary) for (const r of (s.rows || []).filter(x => x.differs)) (diff[`${RC.courseOf(s.label)}|${s.to}`] ||= new Map()).set(r.key, r);
  if (Object.keys(diff).length) {
    L.push('## Sections differ', '', 'No majority, and none is far off. Usually a time each instructor sets, like a live exam.', '', '| Course | Item | Each section (ET) |', '|---|---|---|');
    for (const [k, m] of Object.entries(diff)) for (const r of m.values()) L.push(`| ${k.split('|')[0]} | ${cell(r.name)} | ${cell(r.differs)} |`);
    L.push('');
  }
  const pat = {};
  for (const s of summary.filter(x => !x.own)) for (const r of (s.rows || []).filter(x => x.action === 'pattern')) (pat[`${RC.courseOf(s.label)}|${r.name}|${r.note}`] ||= { s, r });
  if (Object.keys(pat).length) L.push('## Same in every section', '', 'Off the module\'s week, but all sections agree, so probably on purpose. If one is wrong, the master shell probably has it too.', '',
    ...Object.values(pat).map(({ s, r }) => `- ${RC.courseOf(s.label)}, ${r.name}: ${r.note}`), '');
  if (left.length) L.push('## Skipped or failed', '', ...left.map(s => `- ${s.label}: ${s.skipped || s.error}`), '');
  L.push('## All sections', '', '| Section | Old -> new term | To move | Look right | Check | Note |', '|---|---|---|---|---|---|',
    ...summary.filter(s => s.rows).map(s => `| ${s.label} | ${s.from === s.to ? s.to : `${s.from} -> ${s.to}`} | ${count(s, 'change')} | ${count(s, ...LOOKS_RIGHT)} | ${count(s, 'check')} | ${s.own ? 'own schedule, not the term calendar' : s.shift ? `runs ${s.shift} wk off the calendar` : ''} |`), '');
  fs.mkdirSync(OUT, { recursive: true });
  summaryFile = path.join(OUT, `${args.term || 'batch'}_summary${args.saved ? '_saved' : ''}.md`);
  fs.writeFileSync(summaryFile, L.join('\n'));
  console.log(`Summary: ${path.relative(process.cwd(), summaryFile)}`);
}
console.log('\nDue date preview (nothing was changed in Blackboard)\n');
for (const s of summary) {
  if (s.error) { console.log(`  ${s.label}: ${s.error}`); continue; }
  if (s.skipped) { console.log(`  ${s.label}: skipped, ${s.skipped}`); continue; }
  if (summary.length > 12 && !count(s, 'change', 'check')) continue; // long runs: only what needs a look
  console.log(`  ${s.label}${s.from ? (s.from === s.to ? ` ${s.to}` : ` ${s.from} -> ${s.to}`) : ''}: ${count(s, 'change')} to move, ${count(s, ...LOOKS_RIGHT)} look right, ${count(s, 'check')} to check`);
  console.log(`    ${path.relative(process.cwd(), s.file)}`);
}
if (args.open && summaryFile) try { spawn('explorer.exe', [summaryFile], { detached: true, stdio: 'ignore' }).unref(); } catch {}
process.exit(summary.some(s => s.error) ? 1 : 0);
