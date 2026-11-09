import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSdkRunner } from './sdk-runner.js';

const cfg = mkdtempSync(join(tmpdir(), 'aico-emptycfg-'));
const wt = mkdtempSync(join(tmpdir(), 'aico-smoke-wt-'));
const exe = process.argv[2];
const runner = new AgentSdkRunner();
const timer = setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 60000);
for await (const e of runner.run({ prompt: 'say hi', worktree: wt, taskClass: 'qa', taskCapCents: 50, extraEnv: { CLAUDE_CONFIG_DIR: cfg }, ...(exe ? { pathToClaudeCodeExecutable: exe } : {}) }, new AbortController().signal)) {
  console.log(JSON.stringify(e));
}
clearTimeout(timer);
