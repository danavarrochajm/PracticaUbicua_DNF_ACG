import test from 'node:test';
import assert from 'node:assert/strict';
import { MQTTManager } from '../src/mqtt/MQTTManager.js';
import { moveMessage, TOPICS } from '../src/mqtt/ProtocolSchema.js';
import { ChessEngine } from '../src/chess/ChessEngine.js';
import { startBroker } from './helpers/test_broker.js';

const config = (board, match = '', wildcard = true) => ({ BOARD_ID: board, MATCH_ID: match, MQTT_HOST: '127.0.0.1', MQTT_PORT: 1883, MQTT_QOS: 1, MQTT_USE_WILDCARDS: wildcard, timing: { reconnectPeriodMs: 100 } });
const message = (match, seq, board = 'other') => moveMessage({ match_id: match, seq, board_id: board, player_color: 'white', ...new ChessEngine().buildMove('e2e4') });

test('self, duplicate, other match and sequence gaps are classified without executing gaps', () => {
  const manager = new MQTTManager({ config: config('self', 'mesa_01') });
  const ignored = [];
  const gaps = [];
  const published = [];
  manager.on('ignored', item => ignored.push(item.reason));
  manager.on('sequence_gap', item => gaps.push(item.expected));
  manager.publish = (topic, body) => published.push({ topic, body });
  manager.recordConfirmedSeq('mesa_01', 1);
  manager.receive(TOPICS.move('mesa_01'), Buffer.from(JSON.stringify(message('mesa_01', 1, 'self'))));
  manager.receive(TOPICS.move('mesa_01'), Buffer.from(JSON.stringify(message('elsewhere', 1))));
  manager.receive(TOPICS.move('mesa_01'), Buffer.from(JSON.stringify(message('mesa_01', 1))));
  manager.receive(TOPICS.move('mesa_01'), Buffer.from(JSON.stringify(message('mesa_01', 3))));
  assert.deepEqual(ignored, ['self', 'other_match', 'duplicate']);
  assert.deepEqual(gaps, [2]);
  assert.equal(published[0].topic, TOPICS.sync('mesa_01'));
  assert.equal(published[0].body.event_type, 'resync_request');
  assert.equal(manager.lastSeq.get('mesa_01'), 1);
});

test('two match scoped clients coexist on the broker and reconnect API is clean', async t => {
  const broker = await startBroker();
  if (!broker.available) { t.skip(`Local broker unavailable: ${broker.error?.code}`); return; }
  const firstConfig = { ...config('board-a'), MQTT_HOST: broker.host, MQTT_PORT: broker.port };
  const secondConfig = { ...config('board-b'), MQTT_HOST: broker.host, MQTT_PORT: broker.port };
  const first = new MQTTManager({ config: firstConfig });
  const second = new MQTTManager({ config: secondConfig });
  t.after(async () => { first.close(); second.close(); await broker.stop(); });
  const firstReceived = [];
  const secondReceived = [];
  first.onMessage = value => value && firstReceived.push(value);
  second.onMessage = value => value && secondReceived.push(value);
  await Promise.all([first.connect(), second.connect()]);
  const engine = new ChessEngine();
  const move = engine.buildMove('e2e4');
  first.publish(TOPICS.move('mesa_01'), moveMessage({ match_id: 'mesa_01', seq: 1, board_id: 'peer', player_color: 'white', ...move }));
  first.publish(TOPICS.move('mesa_02'), moveMessage({ match_id: 'mesa_02', seq: 1, board_id: 'peer2', player_color: 'white', ...move }));
  for (let count = 0; count < 50 && (firstReceived.length < 2 || secondReceived.length < 2); count++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(new Set(firstReceived.map(item => item.match_id)), new Set(['mesa_01', 'mesa_02']));
  assert.deepEqual(new Set(secondReceived.map(item => item.match_id)), new Set(['mesa_01', 'mesa_02']));
  assert.equal(await first.reconnect(), true);
  await broker.restartBroker();
  for (let count = 0; count < 100 && (!first.connected || !second.connected); count++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(first.connected, true);
  assert.equal(second.connected, true);
});
