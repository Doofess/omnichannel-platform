// Unit tests for the Kotlin model emitter (scripts/openapi/kotlin.mjs). Run by `node --test` through the gate (test:hooks).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generate } from './kotlin.mjs';

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const spec = (schemas) => ({ components: { schemas } });
const real = () => generate(JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/api-contract/openapi.json', import.meta.url)), 'utf8')));

test('object-union emitter emits enum members', () => {
  const mode = { type: 'string', enum: ['a', 'b'] };
  const shape = { type: 'string', enum: ['x', 'y'], 'x-open-enum': true };
  const files = generate(
    spec({
      Foo: { anyOf: [obj({ id: { type: 'string' }, mode, shape }), obj({ id: { type: 'string' }, mode, shape, extra: { type: 'string', enum: ['p'] } }, ['id', 'mode', 'shape'])] },
    }),
  );
  assert.match(files.get('Mode'), /enum class Mode \{\s+@SerialName\("a"\) a,\s+@SerialName\("b"\) b,\s+\}/);
  assert.match(files.get('Shape'), /value class Shape\(val value: String\)/);
  assert.match(files.get('Shape'), /val X = Shape\("x"\)/);
  assert.match(files.get('Extra'), /enum class Extra \{\s+@SerialName\("p"\) p,/);
  const foo = files.get('Foo');
  assert.match(foo, /val mode: Mode,/);
  assert.match(foo, /val shape: Shape,/);
  assert.match(foo, /val extra: Extra\? = null,/);
});

test('a named enum component becomes an enum class, or a value class when open', () => {
  const files = generate(
    spec({
      Thing: obj({ kind: { $ref: '#/components/schemas/ThingKind' }, state: { $ref: '#/components/schemas/ThingState' } }),
      ThingKind: { type: 'string', enum: ['one', 'two'] },
      ThingState: { type: 'string', enum: ['on', 'off'], 'x-open-enum': true },
    }),
  );
  assert.match(files.get('ThingKind'), /enum class ThingKind \{\s+@SerialName\("one"\) one,\s+@SerialName\("two"\) two,\s+\}/);
  assert.match(files.get('ThingState'), /value class ThingState\(val value: String\)/);
  assert.match(files.get('ThingState'), /val ON = ThingState\("on"\)/);
  assert.match(files.get('Thing'), /val kind: ThingKind,/);
  assert.match(files.get('Thing'), /val state: ThingState,/);
});

test('the package kind, outcome and booked-future enums have specific names', () => {
  const files = real();
  for (const gone of ['Kind', 'Answer', 'Outcome', 'BookedFuture']) assert.equal(files.has(gone), false, `${gone} is still generated`);
  assert.match(files.get('PackageKind'), /value class PackageKind\(val value: String\)/);
  assert.match(files.get('PackageKind'), /val COUNSELLING = PackageKind\("counselling"\)/);
  assert.match(files.get('PackageKindInput'), /enum class PackageKindInput/);
  assert.match(files.get('StandingOccurrenceOutcome'), /value class StandingOccurrenceOutcome/);
  assert.match(files.get('SeriesBookedFuture'), /enum class SeriesBookedFuture/);
  assert.match(files.get('Package'), /val kind: PackageKind,/);
  assert.match(files.get('CreatePackageBody'), /val kind: PackageKindInput\? = null,/);
  assert.match(files.get('StandingOccurrence'), /val outcome: StandingOccurrenceOutcome,/);
  assert.match(files.get('StopSeriesBody'), /val booked_future: SeriesBookedFuture\? = null,/);
  assert.match(files.get('ChangeSeriesBody'), /val booked_future: SeriesBookedFuture\? = null,/);
});

test('an inline enum that clashes by name with a component enum throws, naming both, unless the values are identical', () => {
  const clash = (inline) =>
    spec({
      Widget: obj({ mode: { $ref: '#/components/schemas/Mode' } }),
      Mode: { type: 'string', enum: ['a', 'b'] },
      Gadget: obj({ mode: { type: 'string', enum: inline } }),
    });
  assert.throws(() => generate(clash(['a', 'c'])), /enum name clash: Mode from component Mode \(a, b\) and from Gadget\.mode \(a, c\)/);
  assert.equal(generate(clash(['a', 'b'])).has('Mode'), true);
});

test('--check runs when the script is started through a symlink or junction, not only by its real path', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kotlin-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, 'openapi');
  try {
    symlinkSync(fileURLToPath(new URL('.', import.meta.url)), link, 'junction');
  } catch (e) {
    return t.skip(`cannot create a link here: ${e.code}`);
  }
  const run = spawnSync(process.execPath, [join(link, 'kotlin.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Kotlin models are current\./);
});

test('a union property typed with different enum values in two members throws instead of keeping one', () => {
  const union = (second) =>
    spec({ Foo: { anyOf: [obj({ id: { type: 'string' }, mode: { type: 'string', enum: ['a', 'b'] } }), obj({ id: { type: 'string' }, mode: { type: 'string', enum: second } })] } });
  assert.throws(() => generate(union(['a', 'c'])), /Foo\.mode: the members type it differently/);
  assert.equal(generate(union(['a', 'b'])).has('Mode'), true);
});

test('two open key enums under NAME_OVERRIDES share Key', () => {
  const keys = ['blue', 'violet'];
  const open = { type: 'string', enum: keys, 'x-open-enum': true };
  const files = generate(
    spec({
      AppointmentColour: obj({ key: open, inherited: open }, ['key']),
      TraineeColour: obj({ key: { anyOf: [open, { type: 'null' }] } }),
    }),
  );
  assert.match(files.get('Key'), /value class Key\(val value: String\)/);
  for (const gone of ['AppointmentColourKey', 'TraineeColourKey', 'Inherited']) assert.equal(files.has(gone), false, gone);
  assert.match(files.get('AppointmentColour'), /val key: Key,/);
  assert.match(files.get('AppointmentColour'), /val inherited: Key\? = null,/);
  assert.match(files.get('TraineeColour'), /val key: Key\?/);
});
