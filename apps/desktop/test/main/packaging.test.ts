import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { loadConfig } from '../../src/main/config';

type Builder = {
  appId: string;
  extraMetadata: { name: string };
  artifactName: string;
  win: { target: unknown };
  nsis: { oneClick: boolean; perMachine: boolean };
  publish: Record<string, unknown>;
  electronFuses: Record<string, boolean>;
};

const builder = parse(readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8')) as Builder;

describe('electron-builder.yml', () => {
  it('packaging_is_per_user_one_click_nsis', () => {
    expect(builder.nsis.oneClick).toBe(true);
    expect(builder.nsis.perMachine).toBe(false);
    expect(JSON.stringify(builder.win.target)).toContain('nsis');
  });

  it('feed_is_the_public_releases_repo', () => {
    expect(builder.publish.provider).toBe('github');
    expect(builder.publish.owner).toBe('Doofess');
    expect(builder.publish.repo).toBe('gymbro-desktop-releases');
    expect(builder.publish).not.toHaveProperty('private');
    expect(builder.publish).not.toHaveProperty('token');
  });

  it('fuses_close_node_entry_points', () => {
    expect(builder.electronFuses).toMatchObject({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });

  it('package_name_is_the_staging_name_so_user_data_and_the_lock_are_separate', () => {
    // Electron derives userData, the single-instance lock and the install folder from the package name.
    expect(builder.extraMetadata.name).toBe('gymbro-staff-staging');
  });

  it('artifact_name_keeps_the_version', () => {
    expect(builder.artifactName).toContain('${version}');
  });
});

describe('loadConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('app_id_is_required', () => {
    vi.stubEnv('MAIN_VITE_API_URL', 'http://x');
    vi.stubEnv('MAIN_VITE_SUPABASE_URL', 'http://x');
    vi.stubEnv('MAIN_VITE_SUPABASE_PUBLISHABLE_KEY', 'k');
    vi.stubEnv('MAIN_VITE_PILOT_BRANCH_ID', 'b');
    vi.stubEnv('MAIN_VITE_APP_ID', '');
    expect(() => loadConfig()).toThrow('MAIN_VITE_APP_ID');
    vi.stubEnv('MAIN_VITE_APP_ID', 'il.gymbro.staff.test');
    expect(loadConfig().appId).toBe('il.gymbro.staff.test');
  });
});
