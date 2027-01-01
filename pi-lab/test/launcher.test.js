import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));

test(
  'Pi-Lab sends only the scientific prompt and lab tools to its own provider',
  {
    skip: !process.env.PI_LAB_PI_BIN && 'Set PI_LAB_PI_BIN to a plain Pi executable',
    timeout: 20000,
  },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'pi-lab-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const agent = join(home, 'pi-lab/agent');
    await mkdir(agent, { recursive: true });
    await writeFile(join(home, 'AGENTS.md'), 'UNWANTED_PROJECT_INSTRUCTIONS');
    let request;
    const server = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      request = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const choices = [{ index: 0, delta: { role: 'assistant', content: 'Ready' }, finish_reason: 'stop' }];
      res.end('data: ' + JSON.stringify({ choices }) + '\n\ndata: [DONE]\n\n');
    });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    t.after(() => server.close());
    const config = JSON.parse(await readFile(join(root, 'pi-lab/profile/models.example.json'), 'utf8'));
    config.providers['pi-lab'].baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
    await writeFile(join(agent, 'models.json'), JSON.stringify(config));
    const child = run(join(root, 'scripts/pi-lab'), ['-p', 'Hello'], {
      cwd: home,
      timeout: 15000,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        XDG_CONFIG_HOME: home,
        XDG_STATE_HOME: home,
        PI_LAB_PI_BIN: process.env.PI_LAB_PI_BIN,
        PI_LAB_QWEN_KEY: 'fixture',
        PI_LAB_API: '',
      },
    });
    child.child.stdin.end();
    await child;
    assert.equal(request.model, 'qwen4-orchestrator');
    const prompt = request.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n');
    assert.match(prompt, /scientific collaborator/);
    assert.match(prompt, /lab_gather.*without proposals/);
    const gather = request.tools.find(t => t.function.name === 'lab_gather').function;
    assert.match(gather.description, /directly into the Library/);
    const principles = (await readFile(join(root, 'config/agent/scientific-principles.md'), 'utf8')).trim();
    assert.equal(prompt.split(principles).length, 2);
    for (const axis of ["Control", "Stewardship", "Scientific Authority"])
      assert.ok(prompt.includes("**" + axis + "**"), axis);
    assert.doesNotMatch(prompt, /Engineering acceptance checks/);
    assert.doesNotMatch(prompt, /coding assistant|UNWANTED_PROJECT_INSTRUCTIONS|fleet-subagents/i);
    assert.deepEqual(request.tools.map((x) => x.function.name).sort(), [
      'lab_draft',
      'lab_gather',
      'lab_governance',
      'lab_plate',
      'lab_preview',
      'lab_propose',
      'lab_query',
    ]);
    assert.ok((await readdir(join(home, 'pi-lab/sessions'))).some((f) => f.endsWith('.jsonl')));
  },
);
