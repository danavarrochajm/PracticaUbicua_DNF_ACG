import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartChessboardController } from '../src/main/SmartChessboardController.js';
import { startBroker } from './helpers/test_broker.js';

const waitFor = async predicate => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('Timed out waiting for MQTT integration state');
};

test('local physical move is detected, validated, sequenced and published', async t => {
  const board = new SmartChessboardController({ config: { BOARD_ID: 'local', MATCH_ID: 'local-match', calibration: {} } });
  t.after(() => board.close());
  await board.initialize();
  await board.startGame({ match_id: 'local-match', player_color: 'white' });
  const published = [];
  board.mqtt.publishMove = message => published.push(message);
  assert.equal((await board.simulateMove('e2', 'e4')).status, 'PUBLISHED');
  assert.equal(published[0].seq, 1);
  assert.equal(published[0].uci, 'e2e4');
  assert.deepEqual(['DETECT_LOCAL_MOVE', 'VALIDATE_LOCAL_MOVE', 'PUBLISH_LOCAL_MOVE'].every(state => board.stateHistory.includes(state)), true);
});

test('both controllers verify all ten half-moves and the capture removal phase', async t => {
  const white = new SmartChessboardController({ config: { BOARD_ID: 'white-board', MATCH_ID: 'integration', calibration: {} } });
  const black = new SmartChessboardController({ config: { BOARD_ID: 'black-board', MATCH_ID: 'integration', calibration: {} } });
  t.after(async () => { await white.close(); await black.close(); });
  await Promise.all([white.initialize(), black.initialize()]);
  await white.startGame({ match_id: 'integration', player_color: 'white' });
  await black.startGame({ match_id: 'integration', player_color: 'black' });
  const sequence = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4'];
  const boards = [white, black];
  for (let index = 0; index < sequence.length; index++) {
    const sender = boards[index % 2];
    const receiver = boards[1 - (index % 2)];
    const move = sender.engine.buildMove(sequence[index]);
    sender.seq++;
    const message = {
      ...move, match_id: 'integration', seq: sender.seq, board_id: sender.config.BOARD_ID,
      player_color: sender.playerColor, timestamp: Math.floor(Date.now() / 1000),
    };
    assert.equal((await receiver.receiveMessage(message)).status, 'PENDING');
    const expected = receiver.engine.clone();
    expected.buildMove(sequence[index]);
    if (move.atomic_actions.removals.length) {
      const interim = { ...receiver.board.livePhysicalOccupancy, [move.atomic_actions.removals[0].at]: false };
      assert.equal((await receiver.processOccupancy(interim)).status, 'IN_PROGRESS');
      assert.equal(receiver.replication.nextStep().type, 'move');
    }
    assert.equal((await receiver.processOccupancy(expected.boardOccupancy())).status, 'COMPLETED');
    sender.board.setPhysical(expected.boardOccupancy());
    sender.board.confirmedPhysicalOccupancy = expected.boardOccupancy();
  }
  assert.equal(white.engine.fen, black.engine.fen);
  assert.equal(white.seq, 10);
  assert.equal(black.seq, 10);
  assert.equal(white.engine.turn, 'white');
  assert.equal(black.engine.turn, 'white');
});

test('two boards complete the ten half-move Section 14.1 sequence', async t => {
  const broker = await startBroker();
  if (!broker.available) { t.skip(`Local broker unavailable: ${broker.error?.code}`); return; }
  const config = boardId => ({ BOARD_ID: boardId, MATCH_ID: 'integration', MQTT_HOST: broker.host, MQTT_PORT: broker.port, MQTT_QOS: 1, MQTT_USE_WILDCARDS: false, calibration: {}, timing: { reconnectPeriodMs: 100 } });
  const white = new SmartChessboardController({ config: config('white-board') });
  const black = new SmartChessboardController({ config: config('black-board') });
  t.after(async () => { await white.close(); await black.close(); await broker.stop(); });
  await Promise.all([white.initialize({ connectMqtt: true }), black.initialize({ connectMqtt: true })]);
  await white.startGame({ match_id: 'integration', player_color: 'white' });
  await black.startGame({ match_id: 'integration', player_color: 'black' });

  const moves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4'];
  const boards = [white, black];
  for (let index = 0; index < moves.length; index++) {
    const sender = boards[index % 2];
    const receiver = boards[1 - (index % 2)];
    const data = sender.engine.buildMove(moves[index]);
    sender.seq++;
    sender.mqtt.recordConfirmedSeq('integration', sender.seq);
    const message = { ...data, match_id: 'integration', seq: sender.seq, board_id: sender.config.BOARD_ID, player_color: sender.playerColor, timestamp: Math.floor(Date.now() / 1000) };
    sender.mqtt.publishMove(message);
    await waitFor(() => receiver.board.pendingRemoteMove?.seq === index + 1);
    const expected = receiver.engine.clone();
    expected.buildMove(moves[index]);
    if (data.atomic_actions.removals.length) {
      const interim = { ...receiver.board.livePhysicalOccupancy };
      interim[data.atomic_actions.removals[0].at] = false;
      assert.equal((await receiver.processOccupancy(interim)).status, 'IN_PROGRESS');
    }
    const result = await receiver.processOccupancy(expected.boardOccupancy());
    assert.equal(result.status, 'COMPLETED', moves[index]);
    sender.board.confirmedPhysicalOccupancy = expected.boardOccupancy();
    sender.board.setPhysical(expected.boardOccupancy());
    assert.equal(receiver.seq, index + 1);
  }
  assert.equal(white.engine.fen, black.engine.fen);
  assert.deepEqual(white.board.livePhysicalOccupancy, black.engine.boardOccupancy());
  assert.deepEqual(black.board.livePhysicalOccupancy, white.engine.boardOccupancy());
  assert.equal(white.seq, 10);
  assert.equal(black.seq, 10);
  assert.equal(white.engine.turn, 'white');
  assert.equal(black.engine.turn, 'white');
  assert.ok(white.stateHistory.includes('VERIFY_REMOTE_MOVE'));
  assert.ok(black.stateHistory.includes('VERIFY_REMOTE_MOVE'));
});
