import test from 'node:test';
import assert from 'node:assert/strict';
import { ChessEngine } from '../src/chess/ChessEngine.js';
import { MoveDetector } from '../src/move_detector/MoveDetector.js';
import { ReplicationManager } from '../src/replication/ReplicationManager.js';

const change = (square, occupied) => ({ square, occupied });
const occupancy = engine => engine.boardOccupancy();

test('capture detection supports victim-first and attacker-first sequences', () => {
  const engine = new ChessEngine('4k3/8/3p4/4P3/8/8/8/4K3 b - - 0 1');
  const before = occupancy(engine);
  const detector = new MoveDetector();
  detector.reset(before);
  const victimRemoved = { ...before, e5: false };
  assert.equal(detector.observe([change('e5', false)], victimRemoved, engine).status, 'INCOMPLETE');
  const lifted = { ...victimRemoved, d6: false };
  detector.observe([change('d6', false)], lifted, engine);
  const placed = { ...lifted, e5: true };
  const first = detector.observe([change('e5', true)], placed, engine);
  assert.equal(first.uci, 'd6e5');

  const whiteTurn = new ChessEngine('4k3/8/3p4/4P3/8/8/8/4K3 w - - 0 1');
  const whiteBefore = occupancy(whiteTurn);
  const secondDetector = new MoveDetector();
  secondDetector.reset(whiteBefore);
  const afterLift = { ...whiteBefore, e5: false };
  secondDetector.observe([change('e5', false)], afterLift, whiteTurn);
  const afterVictim = { ...afterLift, d6: false };
  secondDetector.observe([change('d6', false)], afterVictim, whiteTurn);
  const capture = { ...afterVictim, d6: true };
  assert.equal(secondDetector.observe([change('d6', true)], capture, whiteTurn).uci, 'e5d6');
});

test('en passant prompts victim removal, castling prompts rook movement, and promotions are configurable', () => {
  const epEngine = new ChessEngine('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  const epDetector = new MoveDetector();
  const epBefore = occupancy(epEngine);
  epDetector.reset(epBefore);
  const epPlaced = { ...epBefore, e5: false, d6: true };
  const pending = epDetector.observe([change('e5', false), change('d6', true)], epPlaced, epEngine);
  assert.match(pending.hint, /d5/);
  const epDone = { ...epPlaced, d5: false };
  assert.equal(epDetector.observe([change('d5', false)], epDone, epEngine).uci, 'e5d6');

  const victimFirstDetector = new MoveDetector();
  victimFirstDetector.reset(epBefore);
  const victimGone = { ...epBefore, d5: false };
  assert.equal(victimFirstDetector.observe([change('d5', false)], victimGone, epEngine).status, 'INCOMPLETE');
  const attackerLifted = { ...victimGone, e5: false };
  victimFirstDetector.observe([change('e5', false)], attackerLifted, epEngine);
  const victimFirstDone = { ...attackerLifted, d6: true };
  assert.equal(victimFirstDetector.observe([change('d6', true)], victimFirstDone, epEngine).uci, 'e5d6');

  const epMove = epEngine.clone().buildMove('e5d6');
  const epExpected = epEngine.clone(); epExpected.buildMove('e5d6');
  const epReplica = new ReplicationManager();
  epReplica.begin(epMove, occupancy(epExpected), epBefore);
  assert.equal(epReplica.nextStep().square, 'd5');
  const removedEpVictim = { ...epBefore, d5: false };
  assert.equal(epReplica.observe(removedEpVictim).step.type, 'move');
  assert.deepEqual(epReplica.nextStep(), { type: 'move', from: 'e5', to: 'd6', label: 'DESDE e5', destination: 'HASTA d6' });
  assert.equal(epReplica.observe(occupancy(epExpected)).status, 'COMPLETED');

  const castleEngine = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const castle = new MoveDetector();
  const castleBefore = occupancy(castleEngine);
  castle.reset(castleBefore);
  const kingMoved = { ...castleBefore, e1: false, g1: true };
  assert.match(castle.observe([change('e1', false), change('g1', true)], kingMoved, castleEngine).hint, /h1/);
  const queenCastle = new MoveDetector();
  queenCastle.reset(castleBefore);
  const queenKingMoved = { ...castleBefore, e1: false, c1: true };
  assert.match(queenCastle.observe([change('e1', false), change('c1', true)], queenKingMoved, castleEngine).hint, /a1->d1/);
  for (const [name, code] of [['queen', 'q'], ['rook', 'r'], ['bishop', 'b'], ['knight', 'n']]) {
    castle.setPromotionPiece(name);
    const promotionEngine = new ChessEngine('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const detector = new MoveDetector({ promotion: name });
    const before = occupancy(promotionEngine);
    detector.reset(before);
    const after = { ...before, a7: false, a8: true };
    assert.equal(detector.observe([change('a7', false), change('a8', true)], after, promotionEngine).uci, `a7a8${code}`);

    const capturePromotionEngine = new ChessEngine('1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const capturePromotion = capturePromotionEngine.clone().buildMove(`a7b8${code}`);
    assert.deepEqual(capturePromotion.atomic_actions.removals, [{ at: 'b8' }]);
    assert.equal(capturePromotion.game_context.promoted_to, name);
  }
});

test('canceled manipulation resets cleanly and replication castling requires both pieces', () => {
  const engine = new ChessEngine();
  const detector = new MoveDetector();
  const before = occupancy(engine);
  detector.reset(before);
  detector.observe([change('e2', false)], { ...before, e2: false }, engine);
  assert.equal(detector.observe([change('e2', true)], before, engine).status, 'CANCELED');

  const illegalDetector = new MoveDetector();
  illegalDetector.reset(before);
  const illegal = { ...before, e2: false, e5: true };
  assert.equal(illegalDetector.observe([change('e2', false), change('e5', true)], illegal, engine).status, 'ILLEGAL');

  const castleEngine = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const castleData = castleEngine.clone().buildMove('e1g1');
  const after = castleEngine.clone(); after.buildMove('e1g1');
  const replica = new ReplicationManager();
  const initial = occupancy(castleEngine);
  replica.begin(castleData, occupancy(after), initial);
  assert.equal(replica.observe({ ...initial, e1: false, g1: true }).status, 'IN_PROGRESS');
  assert.equal(replica.observe({ ...initial, e1: false, g1: true, h1: false, f1: true }).status, 'COMPLETED');
});
