import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from './loader.js';
import { DEFAULT_CONFIG } from './types.js';

describe('config loader', () => {
  let tempDir: string | undefined;

  afterEach(async () => {
    delete process.env.EXA_API_KEY;
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('loads Exa integration settings from env-substituted config', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
    process.env.EXA_API_KEY = 'exa-env-key';
    const configPath = join(tempDir, 'config.yaml');
    await writeFile(
      configPath,
      [
        'server:',
        '  port: 3001',
        '  host: 0.0.0.0',
        '  logLevel: info',
        '  workspaceDir: /tmp/cl-workspaces',
        '  cors:',
        '    enabled: true',
        '    origins: ["*"]',
        'schemas:',
        '  source: bundled',
        '  bundledDir: ./schema',
        'repositories: []',
        'integrations:',
        '  exa:',
        '    enabled: true',
        '    apiKey: ${EXA_API_KEY}',
        '    userLocation: US',
        '    defaultSearchType: auto',
      ].join('\n'),
      'utf8',
    );

    const config = await loadConfig({ configPath });
    expect(config.integrations?.exa).toMatchObject({
      enabled: true,
      apiKey: 'exa-env-key',
      userLocation: 'US',
      defaultSearchType: 'auto',
    });
  });

  it('defaults an empty-url repository to embedded local Git', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
    const configPath = join(tempDir, 'config.yaml');
    await writeFile(
      configPath,
      [
        'server:',
        '  port: 3001',
        '  host: 0.0.0.0',
        '  logLevel: info',
        '  dataDir: ~/.computable-lab',
        '  workspaceDir: ~/.computable-lab/workspaces',
        '  cors:',
        '    enabled: true',
        '    origins: ["*"]',
        'schemas:',
        '  source: bundled',
        '  bundledDir: ./schema',
        'repositories:',
        '- id: main',
        '  default: true',
        '  git:',
        '    url: ""',
        '    branch: main',
        '    auth:',
        '      type: none',
        '  namespace:',
        '    baseUri: http://localhost:3001/records/',
        '    prefix: local',
        '  jsonld:',
        '    context: default',
        '  sync:',
        '    mode: manual',
        '    autoCommit: true',
        '    autoPush: false',
        '  records:',
        '    directory: records',
      ].join('\n'),
      'utf8',
    );

    const config = await loadConfig({ configPath });
    expect(config.server.dataDir).toBe('~/.computable-lab');
    expect(config.repositories[0]?.mode).toBe('embedded-git');
    expect(config.repositories[0]?.git.url).toBe('');
    expect(config.repositories[0]?.sync.autoPush).toBe(false);
  });

  it('loads storage devices (local-mount + s3)', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
    const configPath = join(tempDir, 'config.yaml');
    await writeFile(
      configPath,
      [
        'server:',
        '  port: 3001',
        '  host: 0.0.0.0',
        '  logLevel: info',
        '  workspaceDir: /tmp/cl-workspaces',
        '  cors:',
        '    enabled: true',
        '    origins: ["*"]',
        'schemas:',
        '  source: bundled',
        '  bundledDir: ./schema',
        'repositories: []',
        'storageDevices:',
        '  - id: usb0',
        '    label: USB stick',
        '    kind: local-mount',
        '    mountPath: /mnt/usb0',
        '  - id: labnas',
        '    label: Lab NAS',
        '    kind: s3',
        '    bucket: lab-data',
        '    endpoint: http://nas.example:9000',
        "    accessKeyEnv: 'NAS_ACCESS_KEY'",
        "    secretKeyEnv: 'NAS_SECRET_KEY'",
      ].join('\n'),
      'utf8',
    );

    const config = await loadConfig({ configPath });
    expect(config.storageDevices?.map((d) => d.id)).toEqual(['usb0', 'labnas']);
    const labnas = config.storageDevices?.find((d) => d.id === 'labnas');
    expect(labnas?.bucket).toBe('lab-data');
    expect(labnas?.secretKeyEnv).toBe('NAS_SECRET_KEY');
  });

  it('rejects a local-mount storage device without a mountPath', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
    const configPath = join(tempDir, 'config.yaml');
    await writeFile(
      configPath,
      [
        'server:',
        '  port: 3001',
        '  host: 0.0.0.0',
        '  logLevel: info',
        '  workspaceDir: /tmp/cl-workspaces',
        '  cors:',
        '    enabled: true',
        '    origins: ["*"]',
        'schemas:',
        '  source: bundled',
        '  bundledDir: ./schema',
        'repositories: []',
        'storageDevices:',
        '  - id: bad',
        '    label: Bad',
        '    kind: local-mount',
      ].join('\n'),
      'utf8',
    );

    await expect(loadConfig({ configPath })).rejects.toThrow(/mountPath is required/);
  });

  describe('extractor profile defaults', () => {
    it('applies defaults when extractor is absent', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          'server:',
          '  port: 3001',
          '  host: 0.0.0.0',
          '  logLevel: info',
          '  workspaceDir: /tmp/cl-workspaces',
          '  cors:',
          '    enabled: true',
          '    origins: ["*"]',
          'schemas:',
          '  source: bundled',
          '  bundledDir: ./schema',
          'repositories: []',
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.extractor).toBeDefined();
      expect(config.ai?.extractor?.enabled).toBe(false);
      expect(config.ai?.extractor?.baseUrl).toBe('http://appliance-2:8000/v1');
      expect(config.ai?.extractor?.model).toBe('Qwen/Qwen3.5-9B-Instruct');
      expect(config.ai?.extractor?.provider).toBe('openai-compatible');
      expect(config.ai?.extractor?.temperature).toBe(0.0);
      expect(config.ai?.extractor?.max_tokens).toBe(2048);
    });

    it('loads the assuranceThreshold from ai config', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          'server:',
          '  port: 3001',
          '  host: 0.0.0.0',
          '  logLevel: info',
          '  workspaceDir: /tmp/cl-workspaces',
          '  cors:',
          '    enabled: true',
          '    origins: ["*"]',
          'schemas:',
          '  source: bundled',
          '  bundledDir: ./schema',
          'repositories: []',
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
          '  assuranceThreshold: 0.85',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.assuranceThreshold).toBe(0.85);
    });

    it('merges per-field overrides with defaults', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          'server:',
          '  port: 3001',
          '  host: 0.0.0.0',
          '  logLevel: info',
          '  workspaceDir: /tmp/cl-workspaces',
          '  cors:',
          '    enabled: true',
          '    origins: ["*"]',
          'schemas:',
          '  source: bundled',
          '  bundledDir: ./schema',
          'repositories: []',
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
          '  extractor:',
          '    enabled: true',
          '    model: custom-model',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.extractor).toBeDefined();
      expect(config.ai?.extractor?.enabled).toBe(true);
      expect(config.ai?.extractor?.model).toBe('custom-model');
      // Other fields should be at defaults
      expect(config.ai?.extractor?.baseUrl).toBe('http://appliance-2:8000/v1');
      expect(config.ai?.extractor?.provider).toBe('openai-compatible');
      expect(config.ai?.extractor?.temperature).toBe(0.0);
      expect(config.ai?.extractor?.max_tokens).toBe(2048);
    });


    it('allows extractor and inference to point at the same local appliance endpoint', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          'server:',
          '  port: 3001',
          '  host: 0.0.0.0',
          '  logLevel: info',
          '  workspaceDir: /tmp/cl-workspaces',
          '  cors:',
          '    enabled: true',
          '    origins: ["*"]',
          'schemas:',
          '  source: bundled',
          '  bundledDir: ./schema',
          'repositories: []',
          'ai:',
          '  inference:',
          '    provider: openai-compatible',
          '    baseUrl: http://appliance-2:8000/v1',
          '    model: local-protocol-model',
          '  agent: {}',
          '  extractor:',
          '    enabled: true',
          '    baseUrl: http://appliance-2:8000/v1',
          '    model: local-protocol-model',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.inference.baseUrl).toBe('http://appliance-2:8000/v1');
      expect(config.ai?.extractor?.baseUrl).toBe('http://appliance-2:8000/v1');
      expect(config.ai?.extractor?.enabled).toBe(true);
    });

    it('applies baseUrl override while keeping other defaults', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          'server:',
          '  port: 3001',
          '  host: 0.0.0.0',
          '  logLevel: info',
          '  workspaceDir: /tmp/cl-workspaces',
          '  cors:',
          '    enabled: true',
          '    origins: ["*"]',
          'schemas:',
          '  source: bundled',
          '  bundledDir: ./schema',
          'repositories: []',
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
          '  extractor:',
          '    baseUrl: http://localhost:8000/v1',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.extractor).toBeDefined();
      expect(config.ai?.extractor?.baseUrl).toBe('http://localhost:8000/v1');
      // enabled should stay at default (false)
      expect(config.ai?.extractor?.enabled).toBe(false);
      expect(config.ai?.extractor?.model).toBe('Qwen/Qwen3.5-9B-Instruct');
    });
  });

  describe('array union semantics (CFG-UNION-1, Brad ruling (b))', () => {
    // deepMerge must UNION array-valued config keys with DEFAULT_CONFIG
    // (DEFAULT first, then config entries, dedup preserving first occurrence).
    // An explicit config array may NEVER silently drop DEFAULT_CONFIG entries.
    const unionBaseYaml = [
      'server:',
      '  port: 3001',
      '  host: 0.0.0.0',
      '  logLevel: info',
      '  workspaceDir: /tmp/cl-workspaces',
      '  cors:',
      '    enabled: true',
    ];
    const unionTailYaml = [
      'schemas:',
      '  source: bundled',
      '  bundledDir: ./schema',
      'repositories: []',
    ];

    async function writeConfig(lines: string[]): Promise<string> {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(configPath, lines.join('\n'), 'utf8');
      return configPath;
    }

    it('a partial appendOnlyKinds list still yields every DEFAULT_CONFIG entry post-load', async () => {
      const configPath = await writeConfig([
        ...unionBaseYaml,
        '  appendOnlyKinds:',
        '    - attestation',
        ...unionTailYaml,
      ]);

      const config = await loadConfig({ configPath });
      // RED (pre-fix): the array branch REPLACES — result would be ['attestation'].
      // GREEN: union keeps every default and the explicit entry.
      // (VPDF-3 OQ-1 ruling: 'vendor-protocol-candidate' left the defaults —
      // re-extraction UPDATES in place; merge-reconciled against main.)
      expect(config.server.appendOnlyKinds).toEqual([
        'run-prediction', 'dataset-definition', 'dataset-export', 'analysis-decision',
        'audit-event',
        'signature',
        'attestation',
        'material-receiving',
        'conservation-analysis-declaration',
        'conservation-interval',
        'conservation-region-set',
        'sequence-search-snapshot',
        'scientific-dependency-review', 'primer-design-candidate', 'primer-design-decision', 'specificity-scope', 'specificity-decision',
      ]);
      expect(config.server.appendOnlyKinds).toContain('material-receiving');
    });

    it('unions a partial appendOnlyKinds list DEFAULT-first and dedups repeated defaults', async () => {
      const configPath = await writeConfig([
        ...unionBaseYaml,
        '  appendOnlyKinds:',
        '    - audit-event',
        '    - audit-event',
        '    - custom-guard',
        ...unionTailYaml,
      ]);

      const config = await loadConfig({ configPath });
      // DEFAULT order first, then config-only entries in config order;
      // 'audit-event' named twice appears exactly once.
      // (VPDF-3 OQ-1 ruling removed 'vendor-protocol-candidate' from defaults.)
      expect(config.server.appendOnlyKinds).toEqual([
        'run-prediction', 'dataset-definition', 'dataset-export', 'analysis-decision',
        'audit-event',
        'signature',
        'attestation',
        'material-receiving',
        'conservation-analysis-declaration',
        'conservation-interval',
        'conservation-region-set',
        'sequence-search-snapshot',
        'scientific-dependency-review', 'primer-design-candidate', 'primer-design-decision', 'specificity-scope', 'specificity-decision',
        'custom-guard',
      ]);
      expect(
        (config.server.appendOnlyKinds ?? []).filter((k) => k === 'audit-event').length,
      ).toBe(1);
    });

    it('an explicit empty appendOnlyKinds list cannot drop the defaults', async () => {
      const configPath = await writeConfig([
        ...unionBaseYaml,
        '  appendOnlyKinds: []',
        ...unionTailYaml,
      ]);

      const config = await loadConfig({ configPath });
      // Ruling (b): an explicit array may never silently drop DEFAULT entries.
      expect(config.server.appendOnlyKinds).toEqual(
        DEFAULT_CONFIG.server.appendOnlyKinds,
      );
    });

    it('revisionOnEditKinds unions too (same data-knob pattern)', async () => {
      const configPath = await writeConfig([
        ...unionBaseYaml,
        '  revisionOnEditKinds:',
        '    - custom-revision-kind',
        ...unionTailYaml,
      ]);

      const config = await loadConfig({ configPath });
      expect(config.server.revisionOnEditKinds).toEqual([
        ...DEFAULT_CONFIG.server.revisionOnEditKinds!,
        'custom-revision-kind',
      ]);
    });

    it('nested array key server.cors.origins unions with the default', async () => {
      // deepMerge recurses into cors; origins is the nested array case.
      const configPath = await writeConfig([
        ...unionBaseYaml,
        '    origins:',
        '      - https://mylab.org',
        ...unionTailYaml,
      ]);

      const config = await loadConfig({ configPath });
      expect(config.server.cors.origins).toEqual(['*', 'https://mylab.org']);
    });
  });

  describe('shadow-router config block (PROTO-AI-12)', () => {
    const baseYaml = [
      'server:',
      '  port: 3001',
      '  host: 0.0.0.0',
      '  logLevel: info',
      '  workspaceDir: /tmp/cl-workspaces',
      '  cors:',
      '    enabled: true',
      '    origins: ["*"]',
      'schemas:',
      '  source: bundled',
      '  bundledDir: ./schema',
      'repositories: []',
    ];

    it('is absent (OFF) when the block is not in the config', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      // MISSING config = OFF: the field is simply absent, no defaults injected.
      expect(config.ai?.shadowRouter).toBeUndefined();
    });

    it('loads the configured endpoint + kill-switch as data', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
          '  shadowRouter:',
          '    enabled: true',
          '    baseUrl: http://appliance-2:8900/v1',
          '    model: lfm2.5-350m',
          '    timeoutMs: 8000',
          '    telemetryPath: var/shadow-router/events.jsonl',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.shadowRouter).toEqual({
        enabled: true,
        baseUrl: 'http://appliance-2:8900/v1',
        model: 'lfm2.5-350m',
        timeoutMs: 8000,
        telemetryPath: 'var/shadow-router/events.jsonl',
      });
    });

    it('rejects a non-boolean shadowRouter.enabled', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  inference:',
          '    baseUrl: http://localhost:8000/v1',
          '    model: test-model',
          '  agent: {}',
          '  shadowRouter:',
          '    enabled: "yes"',
        ].join('\n'),
        'utf8',
      );

      await expect(loadConfig({ configPath })).rejects.toThrow(/shadowRouter\.enabled must be a boolean/);
    });
  });

  describe('inference thinking controls', () => {
    const baseYaml = [
      'server:',
      '  port: 3001',
      '  host: 0.0.0.0',
      '  logLevel: info',
      '  workspaceDir: /tmp/cl-workspaces',
      '  cors:',
      '    enabled: true',
      '    origins: ["*"]',
      'schemas:',
      '  source: bundled',
      '  bundledDir: ./schema',
      'repositories: []',
    ];

    it('loads enableThinking on the top-level inference block', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  inference:',
          '    baseUrl: http://computable:8082/v1',
          '    model: qwen4-35b',
          '    enableThinking: false',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      expect(config.ai?.inference.enableThinking).toBe(false);
    });

    it('validates enableThinking inside named profiles', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  activeProfile: bad-thinking',
          '  profiles:',
          '    bad-thinking:',
          '      inference:',
          '        baseUrl: http://computable:8082/v1',
          '        model: qwen4-35b',
          '        enableThinking: "off"',
          '      agent: {}',
          '  inference:',
          '    baseUrl: http://computable:8082/v1',
          '    model: qwen4-35b',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      await expect(loadConfig({ configPath })).rejects.toThrow(
        /ai\.profiles\.bad-thinking\.inference\.enableThinking.*enableThinking must be a boolean/,
      );
    });

    it('validates structured thinkingLevels on profiles', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  activeProfile: bad-levels',
          '  profiles:',
          '    bad-levels:',
          '      inference:',
          '        baseUrl: http://computable:8082/v1',
          '        model: qwen4-35b',
          '        thinkingLevels:',
          '          - off',
          '          - on',
          '      agent: {}',
          '  inference:',
          '    baseUrl: http://computable:8082/v1',
          '    model: qwen4-35b',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      await expect(loadConfig({ configPath })).rejects.toThrow(
        /ai\.profiles\.bad-levels\.inference\.thinkingLevels.*thinkingLevels must be an object/,
      );
    });

    it('loads a valid thinkingLevels map on a profile', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cl-config-'));
      const configPath = join(tempDir, 'config.yaml');
      await writeFile(
        configPath,
        [
          ...baseYaml,
          'ai:',
          '  activeProfile: qwen4-local',
          '  profiles:',
          '    qwen4-local:',
          '      inference:',
          '        baseUrl: http://computable:8082/v1',
          '        model: qwen4-35b',
          '        enableThinking: false',
          '        defaultThinkingLevel: off',
          '        thinkingLevels:',
          '          off:',
          '            label: Off',
          '            enableThinking: false',
          '          on:',
          '            label: On',
          '            enableThinking: true',
          '      agent: {}',
          '  inference:',
          '    baseUrl: http://computable:8082/v1',
          '    model: qwen4-35b',
          '  agent: {}',
        ].join('\n'),
        'utf8',
      );

      const config = await loadConfig({ configPath });
      const profile = config.ai?.profiles?.['qwen4-local'];
      expect(profile?.inference.enableThinking).toBe(false);
      expect(profile?.inference.defaultThinkingLevel).toBe('off');
      expect(profile?.inference.thinkingLevels).toBeDefined();
    });
  });
});
