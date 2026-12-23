// Run with Node 22.18+ and a local CL config. Never send conversation data.
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { permanentPrompt, promptDigest, promptVersion, systemMessage } from '../src/ai/universalPrompt.ts';

const [configPath, ...profiles] = process.argv.slice(2);
if (!configPath) throw new Error('Usage: node scripts/qualify-prompt.mjs CONFIG [PROFILE ...]');
const { ai } = parse(await readFile(configPath, 'utf8'));
for (const profile of profiles.length ? profiles : [ai.activeProfile]) {
  const config = profile ? ai.profiles[profile]?.inference : ai.inference;
  if (config?.provider !== 'openai-compatible') throw new Error('Select a local compatible profile.');
  const { baseUrl, apiKey, model } = config;
  const url = new URL(baseUrl);
  const headers = { 'Content-Type':'application/json', ...(apiKey ? { Authorization:'Bearer '+apiKey } : {}) };
  async function post(endpoint, data) {
    const response = await fetch(new URL(endpoint, url), {
      method:'POST', headers, body:JSON.stringify(data), redirect:'error', signal:AbortSignal.timeout(30000),
    });
    if ([404,405].includes(response.status)) return null;
    if (!response.ok) throw new Error('Profile '+profile+' returned HTTP '+response.status);
    return response.json();
  }
  const tokenizer = await post('/tokenize', {content:permanentPrompt, add_special:false, model});
  const probe = tokenizer ? null : await post(url.pathname.replace(/\/$/,'')+'/chat/completions', {
    model, messages:[systemMessage(),{role:'user',content:'Reply OK'}],
    max_tokens:1, chat_template_kwargs:{enable_thinking:false},
  });
  const tokens = tokenizer?.tokens?.length ?? probe?.usage?.prompt_tokens;
  if (!Number.isSafeInteger(tokens) || tokens < 1) throw new Error('No reliable token count returned.');
  console.log(JSON.stringify({profile, model, promptVersion, promptDigest, tokens,
    measurement:tokenizer ? 'model tokenizer' : 'provider input including framing and test request'}));
  if (tokens >= 500) process.exitCode=1;
}
