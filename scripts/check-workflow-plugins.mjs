#!/usr/bin/env node
// Check the files the installer will receive. No provider requests, environment
// lookups for credentials, or tool calls are needed to review these boundaries.
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {packagePlugin, ROOT} from './package-plugin.mjs';

const workflows = {
  github: {
    url: 'https://api.githubcopilot.com/mcp/',
    recipe: 'https://api.githubcopilot.com/mcp/readonly',
    bearer: 'GITHUB_PERSONAL_ACCESS_TOKEN',
    reads: ['pull_request_read', 'get_file_contents', 'issue_read', 'list_issues', 'search_issues',
      'search_pull_requests', 'list_commits', 'list_issue_types', 'get_label'],
    writes: ['pull_request_review_write', 'add_comment_to_pending_review', 'add_issue_comment', 'issue_write'],
    disabled: ['merge_pull_request'],
  },
  linear: {
    url: 'https://mcp.linear.app/mcp',
    reads: ['list_issues', 'get_issue', 'list_comments', 'list_teams', 'list_users', 'list_issue_statuses',
      'list_issue_labels', 'list_projects', 'get_project', 'list_cycles', 'get_status_updates'],
    writes: ['save_issue', 'save_comment', 'save_status_update'],
    disabled: ['delete_comment', 'delete_attachment', 'delete_status_update'],
  },
  notion: {
    url: 'https://mcp.notion.com/mcp',
    reads: ['notion-search', 'notion-fetch'],
    writes: [],
  },
};

const read = (dir, file) => readFileSync(join(dir, file), 'utf8');
const json = (dir, file) => JSON.parse(read(dir, file));

// Fail without printing the supplied declaration. A regression could put
// credential material in an otherwise harmless field.
export function checkWorkflow(id, dir, recipe) {
  const policy = workflows[id];
  const name = id + '-workflow';
  const expect = (ok, field) => {
    if (!ok) throw new Error(name + ' needs review for ' + field);
  };
  const auth = policy.bearer ? 'bearer' : 'oauth';
  expect(recipe?.id === id && recipe.url === (policy.recipe ?? policy.url) && recipe.auth === auth, 'catalog endpoint or auth');
  const manifest = json(dir, 'plugin.json');
  expect(manifest.name === name, 'plugin identity');
  const ext = manifest.extensions?.['net.codewhale'];
  expect(isDeepStrictEqual(ext?.capabilities, {network_hosts: [new URL(policy.url).hostname]}), 'capabilities');
  const doc = json(dir, 'mcp.json');
  const server = doc.mcpServers?.[id];
  const settings = server?.extensions?.['net.codewhale'];
  const enabled = settings?.enabled_tools;
  expect(Array.isArray(enabled) && isDeepStrictEqual([...enabled].sort(), [...policy.reads, ...policy.writes].sort()), 'tool filter');
  const expected = {
    connect_timeout: 30,
    execute_timeout: 60,
    enabled_tools: enabled,
  };
  if (policy.bearer) expected.bearer_token_env_var = policy.bearer;
  if (policy.disabled) expected.disabled_tools = policy.disabled;
  expect(isDeepStrictEqual(doc.mcpServers, {[id]: {
    type: 'streamable-http',
    url: policy.url,
    extensions: {'net.codewhale': expected},
  }}), 'server declaration');

  const serverId = ['plugin', Buffer.byteLength(name), name, id].join('-');
  const readme = read(dir, 'README.md');
  const setup = policy.bearer ?? ('codewhale mcp login ' + serverId);
  expect(readme.includes(setup), 'setup instructions');
  if (!policy.bearer) expect(readme.includes('codewhale mcp logout ' + serverId), 'logout instructions');
  return {
    name, version: manifest.version, serverId, url: policy.url, auth, setup,
    readTools: policy.reads.length, writeTools: policy.writes.length,
  };
}

export function checkPackages() {
  const {connections} = json(ROOT, 'connections/catalog.json');
  const output = mkdtempSync(join(tmpdir(), 'cw-workflows-'));
  try {
    return Object.keys(workflows).map(id => {
      const bundle = packagePlugin(id + '-workflow', output);
      return checkWorkflow(id, bundle.path, connections.find(row => row.id === id));
    });
  } finally {
    rmSync(output, {recursive: true, force: true});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = checkPackages();
  if (process.argv.includes('--json')) console.log(JSON.stringify({offline: true, workflows: rows}, null, 2));
  else for (const row of rows) {
    console.log('%s %s (offline)  %d read tools, %d write tools  %s',
      row.name, row.version, row.readTools, row.writeTools, row.setup);
  }
}
