import test from 'node:test';
import assert from 'node:assert/strict';
import { ChessEngine } from '../src/chess/ChessEngine.js';
import { ReplicationManager } from '../src/replication/ReplicationManager.js';
import { SmartChessboardController } from '../src/main/SmartChessboardController.js';

test('capture removal is a required first step and completion checks all 64 squares', () => {
  const engine = new ChessEngine('4k3/8/3p4/4P3/8/8/8/4K3 w - - 0 1');
  const before = engine.boardOccupancy();
  const move = engine.clone().buildMove('e5d6');
  const expected = engine.clone(); expected.buildMove('e5d6');
  const manager = new ReplicationManager();
  manager.begin(move, expected.boardOccupancy(), before);
  assert.equal(manager.nextStep().type, 'remove');
  const notRemoved = { ...before, d4: false, e3: true };
  assert.notEqual(manager.observe(notRemoved).status, 'COMPLETED');
});

test('wrong square reports extra and expected squares; corrected board recovers', () => {
  const controller = new SmartChessboardController({ config: { BOARD_ID: 'peer', MATCH_ID: 'm', MQTT_QOS: 1, calibration: {} } });
  const before = controller.engine.boardOccupancy();
  const confirmedFen = controller.engine.fen;
  const messageData = controller.engine.clone().buildMove('e2e4');
  const message = { ...messageData, match_id: 'm', seq: 1, timestamp: 1, board_id: 'other', player_color: 'white' };
  controller.playerColor = 'black';
  return (async () => {
    await controller.initialize();
    await controller.startGame({ match_id: 'm', player_color: 'black' });
    assert.equal((await controller.receiveMessage(message)).status, 'PENDING');
    assert.equal(controller.engine.fen, confirmedFen);
    const pending = controller.board.pendingRemoteMove;
    assert.equal((await controller.receiveMessage(message)).reason, 'duplicate');
    const resyncs = [];
    controller.mqtt.publish = (topic, body) => resyncs.push({ topic, body });
    controller.mqtt.emit('connect');
    assert.equal(resyncs[0].body.expected_seq, 1);
    assert.equal(controller.board.pendingRemoteMove, pending);
    const wrong = { ...before, e2: false, e3: true };
    const error = await controller.processOccupancy(wrong);
    assert.equal(error.status, 'ERROR');
    assert.equal(error.errorSquare, 'e3');
    assert.equal(error.expectedSquare, 'e4');
    assert.deepEqual(controller.hardware.displays[0x3c].slice(0, 2), ['ERROR', 'CASILLA e3']);
    assert.deepEqual(controller.hardware.displays[0x3d], ['ESPERADO', 'e4']);
    assert.equal(controller.state, 'ERROR_CORRECTION');
    const corrected = messageData.atomic_actions.moves[0];
    const result = await controller.processOccupancy({ ...before, [corrected.from]: false, [corrected.to]: true });
    assert.equal(result.status, 'COMPLETED');
    assert.equal(controller.engine.boardOccupancy().e4, true);
    assert.equal(controller.seq, 1);
    await controller.close();
  })();
});

test('unrelated altered squares remain errors and missing piece is never completed', () => {
  const before = new ChessEngine().boardOccupancy();
  const simulated = new ChessEngine(); simulated.buildMove('e2e4');
  const manager = new ReplicationManager();
  manager.begin({ atomic_actions: { moves: [{ from: 'e2', to: 'e4' }], removals: [] } }, simulated.boardOccupancy(), before);
  const lifted = { ...before, e2: false };
  assert.equal(manager.observe(lifted).status, 'IN_PROGRESS');
  assert.equal(manager.observe(lifted).status, 'IN_PROGRESS');
  const corrupted = { ...lifted, a1: false };
  const error = manager.observe(corrupted);
  assert.equal(error.status, 'ERROR');
  assert.ok(error.diffs.length >= 2);
});
