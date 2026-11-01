import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

it('the appointments sources never use device-zone date APIs', () => {
  const dir = join(__dirname, '..', '..', 'src', 'appointments');
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8');
    expect(text).not.toMatch(/toLocaleTimeString|getHours|getDate/);
  }
});
