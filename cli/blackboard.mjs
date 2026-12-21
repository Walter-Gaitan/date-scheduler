// The Blackboard connection lives in the Blackboard testing repo
// (scripts/lib/), so there is one copy to fix. This file finds that repo and
// loads the read-only lookups from it.
//
// Looked for in this order: the BB_TESTING_REPO environment variable, the path
// in blackboard-testing-path.txt (not saved to git), then the usual folders.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PATH_FILE = path.join(ROOT, 'blackboard-testing-path.txt');
const NEEDED = ['scripts/lib/bb-api.mjs', 'scripts/lib/chrome.mjs'];

export function testingRepo(env = process.env) {
  let fromFile = null;
  try { fromFile = fs.readFileSync(PATH_FILE, 'utf8').trim(); } catch {}
  const names = ['Blackboard testing', 'Blackboard-testing-with-antigravity'];
  const parents = [path.dirname(ROOT), path.join(os.homedir(), 'OneDrive - Pacific College of Health and Science'), os.homedir()];
  const set = env.BB_TESTING_REPO || fromFile;
  // A path set by hand is the only one tried, so a typo isn't hidden.
  const places = set ? [set] : parents.flatMap(p => names.map(n => path.join(p, n)));
  const hit = places.find(p => NEEDED.every(f => fs.existsSync(path.join(p, f))));
  if (hit) return hit;
  throw new Error(`Can't find an up-to-date Blackboard testing repo (needs ${NEEDED.join(' and ')}).\nLooked in:\n${places.map(p => `  ${p}`).join('\n')}\nUpdate that repo, or put its folder path in ${path.basename(PATH_FILE)}.`);
}

/** The testing repo's lookups, with the QA Chrome window open and connected: { bb, api } */
export async function connect() {
  const repo = testingRepo();
  const load = f => import(pathToFileURL(path.join(repo, f)).href);
  const [bb, chrome] = await Promise.all(NEEDED.map(load));
  if (!(await chrome.ensureChrome())) throw new Error('The QA Chrome window didn\'t open. Open "Open QA Chrome.cmd" in the Blackboard testing repo, sign in to Blackboard, then run this again.');
  return { bb, api: await bb.openApi() };
}
