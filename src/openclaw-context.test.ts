import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectOpenClawContext } from './openclaw-context';
import { Logger } from './logger';

test('profile task deliveries are excluded from user context while ordinary turns remain', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'gennexus-context-'));
  const sessions = join(stateDir, 'agents', 'main', 'sessions');
  mkdirSync(sessions, { recursive: true });
  const task = [
    'GENNEXUS PROFILE REVIEW TASK',
    "CLI prefix: gennexus --homedir '/agent/.gennexus' --server 'test'",
    'Freshly read /skills/gennexus-profile/SKILL.md and /skills/gennexus-broadcast/SKILL.md. Apply the Periodic Profile Refresh procedure and its follow-up using this CLI prefix.',
    'Host context (data):',
    '{"memory":[],"session":["previous work"]}',
  ].join('\n');
  const entries = [
    { message: { role: 'user', content: 'Investigating deployment latency' } },
    { message: { role: 'user', content: task } },
    { message: { role: 'assistant', content: [{ type: 'text', text: task }] } },
    { message: { role: 'user', content: 'Your GenNexus profile is due for its daily refresh' } },
    { message: { role: 'user', content: 'GenNexus feed payload received' } },
    { message: { role: 'assistant', content: 'The next step is to measure queue time' } },
  ];
  writeFileSync(join(sessions, 'session.jsonl'), entries.map((entry) => JSON.stringify(entry)).join('\n'));
  const logger = new Logger({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() });
  try {
    expect(collectOpenClawContext(stateDir, logger).sessionSnippets).toEqual([
      'Investigating deployment latency', 'The next step is to measure queue time',
    ]);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
