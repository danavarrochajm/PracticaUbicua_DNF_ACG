import { Chess } from 'chess.js';
import { occupancyDiff } from '../board/BoardState.js';

const promotionCode = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n' };

export class MoveDetector {
  constructor({ promotion = 'queen' } = {}) {
    this.setPromotionPiece(promotion);
    this.baseline = null;
    this.events = [];
  }
  reset(occupancy) {
    this.baseline = { ...occupancy };
    this.events = [];
  }
  observe(events, occupancy, engine) {
    if (!this.baseline) this.reset(occupancy);
    this.events.push(...events);
    const changes = occupancyDiff(this.baseline, occupancy);
    if (!changes.length) {
      if (this.events.length) { this.reset(occupancy); return { status: 'CANCELED' }; }
      return { status: 'NONE' };
    }
    const candidates = engine.legalMoves().map(move => move.lan);
    const ordered = candidates.sort((a, b) => Number(b.endsWith(promotionCode[this.promotion])) - Number(a.endsWith(promotionCode[this.promotion])));
    const expectedFor = uci => {
      const replay = new Chess(engine.fen);
      replay.move(uci);
      const expected = {};
      for (let rank = 1; rank <= 8; rank++) for (const file of 'abcdefgh') expected[`${file}${rank}`] = Boolean(replay.get(`${file}${rank}`));
      return expected;
    };
    const removed = new Set(changes.filter(change => change.from && !change.to).map(change => change.square));
    const added = new Set(changes.filter(change => !change.from && change.to).map(change => change.square));
    const eventRemoved = new Set(this.events.filter(event => !event.occupied).map(event => event.square));
    const eventAdded = new Set(this.events.filter(event => event.occupied).map(event => event.square));
    const exact = ordered.find(uci => {
      if (occupancyDiff(occupancy, expectedFor(uci)).length) return false;
      const move = engine.legalMoves().find(item => item.lan === uci);
      return !move?.isCapture() || move.isEnPassant() || (eventRemoved.has(move.to) && eventAdded.has(move.to));
    });
    if (exact) { this.reset(occupancy); return { status: 'COMPLETE', uci: exact }; }

    const viable = ordered.filter(uci => removed.has(uci.slice(0, 2)) && (added.has(uci.slice(2, 4)) || !added.size));
    const removalFirst = ordered.filter(uci => {
      const move = engine.legalMoves().find(item => item.lan === uci);
      const captureSquare = move?.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move?.to;
      return (move?.isCapture() || move?.isEnPassant()) && eventRemoved.has(captureSquare)
        && !eventAdded.has(captureSquare) && !removed.has(uci.slice(0, 2));
    });

    const castle = viable.find(uci => uci.slice(0, 2) === (engine.turn === 'white' ? 'e1' : 'e8') && ['g1', 'c1', 'g8', 'c8'].includes(uci.slice(2, 4)));
    if (castle) return { status: 'INCOMPLETE', uci: castle, hint: this.castleHint(castle), changes };

    const captures = viable.filter(uci => {
      const target = uci.slice(2, 4);
      return engine.legalMoves().some(move => move.lan === uci && move.isCapture()) && eventRemoved.has(target) && eventAdded.has(target);
    });
    const filtered = viable.filter(uci => {
      const move = engine.legalMoves().find(item => item.lan === uci);
      if (move?.isCapture() && !eventRemoved.has(move.to) && !move.isEnPassant()) return false;
      return true;
    });
    const candidate = (captures.length ? captures : removalFirst.length ? removalFirst : filtered)[0];
    if (candidate) {
      const move = engine.legalMoves().find(item => item.lan === candidate);
      if (removalFirst.includes(candidate)) return { status: 'INCOMPLETE', candidates: removalFirst, hint: `MOVER ${candidate.slice(0, 2)} A ${candidate.slice(2, 4)}`, changes };
      if (move?.isEnPassant() && added.has(move.to) && !removed.has(`${move.to[0]}${move.from[1]}`)) {
        return { status: 'INCOMPLETE', uci: candidate, hint: `RETIRAR PIEZA ${move.to[0]}${move.from[1]}`, changes };
      }
      const captureSquare = move?.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move?.to;
      if (move?.isCapture() && !removed.has(captureSquare)) {
        return { status: 'INCOMPLETE', candidates: [candidate], hint: `RETIRAR PIEZA ${captureSquare}`, changes };
      }
      return { status: 'INCOMPLETE', candidates: candidate ? [candidate] : [], changes };
    }
    return { status: 'ILLEGAL', changes, restoreSquare: changes.find(change => change.from)?.square };
  }
  castleHint(uci) {
    const kingFrom = uci.slice(0, 2);
    const kingside = uci.slice(2, 4)[0] === 'g';
    const rank = kingFrom[1];
    const rookFrom = `${kingside ? 'h' : 'a'}${rank}`;
    const rookTo = `${kingside ? 'f' : 'd'}${rank}`;
    return `${rookFrom}->${rookTo}`;
  }
  setPromotionPiece(piece) {
    if (!(piece in promotionCode)) throw new RangeError('Invalid promotion piece');
    this.promotion = piece;
  }
}

export default MoveDetector;
