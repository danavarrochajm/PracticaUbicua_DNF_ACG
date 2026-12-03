import test from 'node:test';
import assert from 'node:assert/strict';
import { ChessEngine } from '../src/chess/ChessEngine.js';
import { gameStartMessage, moveMessage, TOPICS, validateMessage } from '../src/mqtt/ProtocolSchema.js';

test('JSON v2 messages and topic helpers follow the schema', () => {
  assert.equal(TOPICS.move('mesa_01'), 'chess/match/mesa_01/move');
  const start = gameStartMessage({ match_id: 'm', white_board_id: 'w', black_board_id: 'b', time_control_sec: 300 });
  assert.equal(start.timestamp, Math.floor(Date.now() / 1000));
  assert.equal(validateMessage(JSON.stringify(start)).event_type, 'game_start');
  const engine = new ChessEngine();
  const message = moveMessage({ match_id: 'm', seq: 1, board_id: 'w', player_color: 'white', ...engine.clone().buildMove('e2e4') });
  assert.equal(validateMessage(message).game_context.promoted_to, null);
  assert.equal(message.atomic_actions.moves[0].to, 'e4');
  assert.throws(() => validateMessage('{'), SyntaxError);
});

test('legal move generation, captures, castling, en passant, and promotions', () => {
  const engine = new ChessEngine();
  for (const move of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4']) {
    assert.equal(engine.validate(move), true);
    engine.buildMove(move);
  }
  assert.deepEqual(engine.boardOccupancy().d4, true);
  const castle = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').buildMove('e1g1');
  assert.deepEqual(castle.atomic_actions.moves, [{ from: 'e1', to: 'g1' }, { from: 'h1', to: 'f1' }]);
  const longCastle = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').buildMove('e1c1');
  assert.equal(longCastle.atomic_actions.moves[1].to, 'd1');
  const ep = new ChessEngine('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1').buildMove('e5d6');
  assert.deepEqual(ep.atomic_actions.removals, [{ at: 'd5' }]);
  for (const piece of ['q', 'r', 'b', 'n']) {
    const promotion = new ChessEngine('4k3/P7/8/8/8/8/8/4K3 w - - 0 1').buildMove(`a7a8${piece}`);
    assert.equal(promotion.uci.at(-1), piece);
    assert.equal(promotion.game_context.promoted_to, { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[piece]);
  }
});

test('check, mate, stalemate, and draw state are exposed', () => {
  assert.equal(new ChessEngine('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1').isCheck(), true);
  assert.equal(new ChessEngine('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1').isCheckmate(), true);
  assert.equal(new ChessEngine('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').isStalemate(), true);
  assert.equal(new ChessEngine('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').isDraw(), true);
  assert.equal(new ChessEngine('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1').isGameOver(), true);
});
