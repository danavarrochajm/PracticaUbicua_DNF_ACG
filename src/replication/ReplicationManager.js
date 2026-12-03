import { occupancyDiff } from '../board/BoardState.js';

const same = (a, b) => occupancyDiff(a, b).length === 0;

export class ReplicationManager {
  constructor() {
    this.pending = null;
  }
  begin(message, expectedOccupancy, initialOccupancy) {
    this.pending = {
      message, expected: { ...expectedOccupancy }, before: { ...initialOccupancy },
      removals: message.atomic_actions.removals.map(item => item.at),
      moves: [...message.atomic_actions.moves], removalSeen: new Set(), moveIndex: 0,
    };
    return this.status(initialOccupancy);
  }
  nextStep() {
    if (!this.pending) return null;
    const p = this.pending;
    const removal = p.removals.find(square => !p.removalSeen.has(square));
    if (removal) return { type: 'remove', square: removal, label: `RETIRAR PIEZA ${removal}` };
    const move = p.moves[p.moveIndex];
    return move ? { type: 'move', ...move, label: `DESDE ${move.from}`, destination: `HASTA ${move.to}` } : null;
  }
  observe(occupancy) {
    if (!this.pending) return { status: 'ERROR', reason: 'No pending replication' };
    const p = this.pending;
    for (const square of p.removals) if (!occupancy[square]) p.removalSeen.add(square);
    while (p.removalSeen.size === p.removals.length && p.moveIndex < p.moves.length) {
      const { from, to } = p.moves[p.moveIndex];
      if (!occupancy[from] && occupancy[to]) p.moveIndex++;
      else break;
    }
    return this.status(occupancy);
  }
  status(occupancy) {
    const p = this.pending;
    if (p.removalSeen.size === p.removals.length && p.moveIndex === p.moves.length && same(occupancy, p.expected)) {
      this.pending = null;
      return { status: 'COMPLETED' };
    }
    const affected = new Set([...p.removals, ...p.moves.flatMap(move => [move.from, move.to])]);
    const unrelated = Object.keys(occupancy).filter(square => !affected.has(square) && occupancy[square] !== p.before[square]);
    const diffs = occupancyDiff(p.expected, occupancy);
    if (!unrelated.length && this.isPlausible(occupancy, p)) return { status: 'IN_PROGRESS', step: this.nextStep() };
    const extraOccupied = diffs.filter(({ from, to }) => !from && to).map(({ square }) => square);
    const missingOccupied = diffs.filter(({ from, to }) => from && !to).map(({ square }) => square);
    const step = this.nextStep();
    return {
      status: 'ERROR', unrelated, extraOccupied, missingOccupied, diffs,
      errorSquare: extraOccupied[0] ?? unrelated[0] ?? step?.to ?? step?.square ?? '?',
      expectedSquare: missingOccupied[0] ?? step?.to ?? step?.square ?? '?',
    };
  }
  isPlausible(occupancy, pending) {
    const changed = occupancyDiff(pending.before, occupancy).map(item => item.square);
    const allowed = new Set([...pending.removals, ...pending.moves.flatMap(move => [move.from, move.to])]);
    return changed.every(square => allowed.has(square));
  }
  clear() {
    this.pending = null;
  }
}

export default ReplicationManager;
