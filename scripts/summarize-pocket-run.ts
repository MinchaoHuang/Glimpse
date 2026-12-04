import {readFileSync} from 'node:fs';
import {formatPocketRunSummary, summarizePocketRun} from '../src/core/pocketRunSummary';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: npm run summarize:pocket-run -- <run.jsonl> [more.jsonl ...]');
  process.exit(1);
}
for (const file of files) {
  console.log(`# ${file}`);
  console.log(formatPocketRunSummary(summarizePocketRun(readFileSync(file, 'utf8'))));
  console.log();
}
