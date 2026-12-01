# Blackboard Date Scheduler

Static page (GitHub Pages) that turns a term schedule into module-by-module due dates for Blackboard assignments and discussions.

- `index.html`: the scheduler. Upload the TDACM schedule (.docx or .pdf), pick a section, and get the class date, due date and discussion reply due date for each module. Export to CSV or copy the table.
- `validator.html`: checks a saved Blackboard page (Ctrl+S) against the schedule and flags date or time mismatches per module.
- `scheduler-core.js`: shared parsing and date logic used by both pages.

## Rules it applies

- Modules run weekly from the first class date to the last class date. Skip weeks are left out, and the module count comes from those dates (you can override it).
- Live TDAC sections are due on the class day, 5 minutes before class starts (class at 4:30 PM means due at 4:25 PM ET).
- Asynchronous sections (no class time) default to Sunday 11:59 PM ET.
- Discussion replies are due on the next module's due date. The last module has no next class, so its reply date is one class week later and is marked with `*`.
- A skip date that doesn't fall on the class day is ignored and flagged as a warning.

## Testing locally

```bash
npm install
python3 -m http.server   # then open http://localhost:8000
```
