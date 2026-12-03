export const AUDIT = Object.freeze([
  'MESSAGE_RECEIVED', 'REMOTE_PENDING', 'REMOTE_REPLICATED', 'LOCAL_VALIDATED',
  'LOCAL_PUBLISHED', 'MOVE_CONFIRMED', 'INCONSISTENCY_DETECTED',
]);

export const occupancyDiff = (a, b) => Object.keys(b).flatMap(square => (
  a[square] === b[square] ? [] : [{ square, from: a[square], to: b[square] }]
));

export class BoardState {
  constructor({ engine, occupancy = engine.boardOccupancy() }) {
    this.engine = engine;
    this.livePhysicalOccupancy = { ...occupancy };
    this.confirmedPhysicalOccupancy = { ...occupancy };
    this.pendingRemoteMove = null;
    this.pendingRemoteExpectedFen = null;
    this.lastConfirmedMove = null;
    this.auditLog = [];
  }
  record(type, details = {}) {
    if (!AUDIT.includes(type)) throw new RangeError(`Unknown audit event: ${type}`);
    this.auditLog.push({ type, timestamp: Date.now(), ...details });
  }
  get physicalOccupancy() { return this.livePhysicalOccupancy; }
  setPhysical(occupancy) {
    this.livePhysicalOccupancy = { ...occupancy };
  }
  diff(a = this.confirmedPhysicalOccupancy, b = this.livePhysicalOccupancy) {
    return occupancyDiff(a, b);
  }
}

export default BoardState;
