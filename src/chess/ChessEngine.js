import { Chess } from 'chess.js';

const promotionNames = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };

export class ChessEngine {
  constructor(fen) {
    this.chess = new Chess(fen);
  }
  get fen() {
    return this.chess.fen();
  }
  get turn() {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }
  clone() {
    return new ChessEngine(this.fen);
  }
  legalMoves(from) {
    return this.chess.moves({ ...(from ? { square: from } : {}), verbose: true });
  }
  validate(uci) {
    return this.legalMoves().some(move => move.lan === uci.toLowerCase());
  }
  buildMove(uci) {
    const candidate = this.legalMoves().find(move => move.lan === uci.toLowerCase());
    if (!candidate) throw new Error(`Illegal move: ${uci}`);
    const move = this.chess.move(uci);
    const actions = { moves: [{ from: move.from, to: move.to }], removals: [] };
    if (move.isCapture() || move.isEnPassant()) {
      actions.removals.push({ at: move.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move.to });
    }
    if (move.isKingsideCastle()) actions.moves.push({ from: move.color === 'w' ? 'h1' : 'h8', to: move.color === 'w' ? 'f1' : 'f8' });
    if (move.isQueensideCastle()) actions.moves.push({ from: move.color === 'w' ? 'a1' : 'a8', to: move.color === 'w' ? 'd1' : 'd8' });
    return {
      event_type: 'move', uci: move.lan, atomic_actions: actions,
      game_context: {
        is_castling: move.isKingsideCastle() || move.isQueensideCastle(),
        is_en_passant: move.isEnPassant(),
        promoted_to: move.promotion ? promotionNames[move.promotion] : null,
        is_check: this.chess.isCheck(), is_mate: this.chess.isCheckmate(),
      },
    };
  }
  apply(uci) {
    return this.buildMove(uci);
  }
  undo() {
    return this.chess.undo();
  }
  isCheck() {
    return this.chess.isCheck();
  }
  isCheckmate() {
    return this.chess.isCheckmate();
  }
  isStalemate() {
    return this.chess.isStalemate();
  }
  isDraw() {
    return this.chess.isDraw();
  }
  isGameOver() {
    return this.chess.isGameOver();
  }
  verifyMove(message) {
    try {
      const expected = this.clone().buildMove(message.uci);
      return JSON.stringify(expected.atomic_actions) === JSON.stringify(message.atomic_actions)
        && (!message.game_context || Object.entries(expected.game_context).every(([key, value]) => message.game_context[key] === value));
    } catch {
      return false;
    }
  }
  boardOccupancy() {
    const result = {};
    for (let rank = 1; rank <= 8; rank++) for (const file of 'abcdefgh') result[`${file}${rank}`] = Boolean(this.chess.get(`${file}${rank}`));
    return result;
  }
}

export default ChessEngine;
