// Config test: the WhatsApp Business MCP server lives only in the read-only whatsapp-reader agent (#279, #284).
// It reads the real repo files, so a change that hands the send or account-changing tools back to a session fails here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HOOKS } from './_helpers.mjs';

const ROOT = path.resolve(HOOKS, '..', '..');
const AGENTS = path.join(ROOT, '.claude', 'agents');
const READER = path.join(AGENTS, 'whatsapp-reader.md');
const SERVER = 'whatsapp_biz';

// The server's read tools, as Claude Code names them (the deferred tool list of a session holding the server, 2026-12-04).
// Every other tool of the server sends a message or changes the Meta account, which only the owner may approve.
const READ_TOOLS = [
  'whatsapp_biz_businesses',
  'whatsapp_biz_accounts',
  'whatsapp_biz_phone_numbers',
  'whatsapp_biz_list_templates',
  'whatsapp_biz_get_template',
  'whatsapp_biz_template_library',
  'whatsapp_biz_onboarding_status',
  'whatsapp_biz_partner_clients',
  'whatsapp_biz_partner_onboarding_status',
  'ping',
].map((t) => `mcp__${SERVER}__${t}`);

// The server's other tools, from the same list: each sends a message or changes the Meta account. `authenticate` and
// `complete_authentication` are Claude Code's sign-in tools for a server that wants OAuth; sign-in goes through `/mcp`.
const CHANGE_TOOLS = [
  'whatsapp_biz_send_message',
  'whatsapp_biz_create_template',
  'whatsapp_biz_create_template_from_library',
  'whatsapp_biz_update_template',
  'whatsapp_biz_delete_template',
  'whatsapp_biz_manage_templates_archival',
  'whatsapp_biz_add_phone_number',
  'whatsapp_biz_register_phone_number',
  'whatsapp_biz_send_verification_code',
  'whatsapp_biz_verify_phone_number',
  'whatsapp_biz_configure_webhooks',
  'whatsapp_biz_subscribe_webhook',
  'whatsapp_biz_configure_payments',
  'whatsapp_biz_publish_app',
  'whatsapp_biz_verify_business',
  'whatsapp_biz_system_user_token',
  'authenticate',
  'complete_authentication',
].map((t) => `mcp__${SERVER}__${t}`);

/** The project settings' deny rules. */
const denyRules = () => JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8')).permissions?.deny ?? [];
/** Does a deny rule hold `tool`: its exact name, the bare server, or a glob over the name. */
const denies = (rule, tool) =>
  rule === tool || rule === `mcp__${SERVER}` || new RegExp(`^${rule.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(tool);

/** The frontmatter block of an agent file, without its `---` fences. */
function frontmatter(file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(fs.readFileSync(file, 'utf8'));
  assert.ok(m, `${path.basename(file)} has no frontmatter`);
  return m[1];
}

/** A top-level list field, written as a comma-separated string or a YAML block list; undefined when absent. */
function listField(fm, key) {
  const lines = fm.split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i < 0) return undefined;
  const inline = lines[i].slice(key.length + 1).trim();
  if (inline) return inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  const items = [];
  for (const l of lines.slice(i + 1)) {
    const item = /^\s+-\s+(.+)$/.exec(l);
    if (!item) break;
    items.push(item[1].trim().replace(/^["']|["']$/g, ''));
  }
  return items;
}

describe('the WhatsApp Business MCP server', () => {
  it('is not a project-level server in .mcp.json', () => {
    const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, '.mcp.json'), 'utf8'));
    assert.deepEqual(Object.keys(mcp.mcpServers ?? {}).filter((k) => k === SERVER || /whatsapp/i.test(k)), []);
    assert.doesNotMatch(JSON.stringify(mcp), /whatsapp|mcp\.facebook\.com/i, '.mcp.json still reaches the WhatsApp server');
  });

  it('is declared by no agent file but whatsapp-reader', () => {
    const others = fs
      .readdirSync(AGENTS)
      .filter((f) => f.endsWith('.md') && f !== 'whatsapp-reader.md')
      .filter((f) => /whatsapp_biz|mcp\.facebook\.com/.test(frontmatter(path.join(AGENTS, f))));
    assert.deepEqual(others, []);
  });

  // Owner, 2026-12-04 (PR #290 review, item 2): a session that still holds the server some other way (a user-scope
  // `claude mcp add`, an older worktree) must not reach its send or account-changing tools either.
  it("has every tool either on whatsapp-reader's list or denied in .claude/settings.json, and none both", () => {
    const reader = listField(frontmatter(READER), 'tools') ?? [];
    const rules = denyRules();
    const denied = (tool) => rules.some((r) => denies(r, tool));
    assert.deepEqual([...READ_TOOLS, ...CHANGE_TOOLS].filter((t) => reader.includes(t) === denied(t)), [], 'tools on both or on neither');
    assert.deepEqual(CHANGE_TOOLS.filter((t) => !denied(t)), [], 'change tools not denied');
    assert.deepEqual(READ_TOOLS.filter(denied), [], 'read tools denied, which would take them from whatsapp-reader too');
  });
});

describe('the whatsapp-reader agent', () => {
  it('declares the server in its own frontmatter', () => {
    const fm = frontmatter(READER);
    assert.match(fm, /^mcpServers:\s*$/m);
    assert.match(fm, new RegExp(`^\\s+-\\s+${SERVER}:\\s*$`, 'm'));
    assert.match(fm, /url:\s*["']?https:\/\/mcp\.facebook\.com\/whatsapp_business_tools["']?\s*$/m);
  });

  it('lists tools, and only the server read tools', () => {
    const tools = listField(frontmatter(READER), 'tools');
    // Why: an agent file with no `tools` inherits every tool, the server's sending ones included.
    assert.ok(tools && tools.length > 0, 'whatsapp-reader has no tools list, so it would inherit every tool');
    assert.deepEqual(tools.filter((t) => !READ_TOOLS.includes(t)), [], 'tools outside the read list');
  });

  it('holds no shell or edit tool', () => {
    const tools = listField(frontmatter(READER), 'tools') ?? [];
    const banned = /^(Bash|PowerShell|Monitor|Edit|Write|NotebookEdit|Agent|Task)(\(|$)|\*/;
    assert.deepEqual(tools.filter((t) => banned.test(t)), []);
  });
});
