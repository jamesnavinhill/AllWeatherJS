import test from 'node:test';
import assert from 'node:assert/strict';
import {createWeather,createWeatherModule,syncWorldSignals} from 'allweatherjs';

test('world signals map weather channels, keep host values and skip non-finite inputs', () => {
  const signals = new Map();
  const state = {...createWeather({preset:'snow',seed:5}).update(0), wetness:.4};
  assert.equal(syncWorldSignals(state, signals), signals);
  assert.equal(signals.get('rainIntensity'), state.rain);
  assert.equal(signals.get('snowIntensity'), state.snow);
  assert.equal(signals.get('snowDepth'), state.snowCover);
  assert.equal(signals.get('wetness'), .4);
  assert.equal(signals.get('windSpeed'), state.speed);
  assert.ok(!signals.has('windDir'));
  assert.ok(!signals.has('temperatureC'));

  const explicit = {...state, rainIntensity:NaN, windDir:1.25, temperatureC:-3.5, windSpeed:Infinity};
  const target = new Map();
  syncWorldSignals(explicit, target);
  assert.equal(target.get('rainIntensity'), state.rain, 'a non-finite override falls back to rain');
  assert.equal(target.get('windSpeed'), state.speed, 'a non-finite override falls back to speed');
  assert.equal(target.get('windDir'), 1.25);
  assert.equal(target.get('temperatureC'), -3.5);

  const missing = {set:5};
  assert.equal(syncWorldSignals(state, null), null);
  assert.equal(syncWorldSignals(null, target), target);
  assert.equal(syncWorldSignals(state, missing), missing);
});

test('the weather module disposes replaced state and stays retired after dispose', () => {
  const events = [];
  let created = 0;
  const module = createWeatherModule({
    id:'test-weather', priority:3, cadence:2,
    createWeatherState() {
      const id = ++created;
      events.push('init' + id);
      return {
        update(dt, host) { events.push('update' + id + ':' + host.eye.x); return {rain:.25 * id}; },
        dispose() { events.push('dispose' + id); }
      };
    }
  });
  assert.equal(module.id, 'test-weather');
  assert.equal(module.version, '1.0.0');
  assert.equal(module.priority, 3);
  assert.equal(module.cadence, 2);
  assert.deepEqual(module.writes, ['rainIntensity','snowIntensity','snowDepth','wetness','windSpeed','windDir','temperatureC']);

  const signals = new Map(), ctx = {signals, eye:{x:2}};
  module.init(ctx);
  module.update(.1, ctx);
  assert.equal(signals.get('rainIntensity'), .25);
  assert.deepEqual(events, ['init1', 'update1:2']);

  module.init(ctx);
  assert.deepEqual(events, ['init1', 'update1:2', 'dispose1', 'init2']);
  module.update(.1, ctx);
  assert.equal(signals.get('rainIntensity'), .5);

  module.dispose();
  module.dispose();
  assert.deepEqual(events, ['init1', 'update1:2', 'dispose1', 'init2', 'update2:2', 'dispose2']);
  signals.clear();
  module.update(.1, ctx);
  assert.equal(events.length, 6, 'a retired module neither updates nor creates state');
  assert.equal(signals.size, 0);

  module.init(ctx);
  module.update(.1, ctx);
  assert.equal(signals.get('rainIntensity'), .75);
  assert.deepEqual(events.slice(-2), ['init3', 'update3:2']);
  module.dispose();
});

test('the weather module creates state lazily and tolerates missing factories', () => {
  const lazy = createWeatherModule({createWeatherState:() => ({update:() => ({wetness:.5})})});
  const signals = new Map();
  lazy.update(0, {signals});
  assert.equal(signals.get('wetness'), .5);
  const empty = createWeatherModule();
  empty.init({signals});
  empty.update(1, {signals});
  assert.equal(signals.size, 1);
  empty.dispose();
});
