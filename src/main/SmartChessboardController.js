import { loadConfig } from '../configuration/config.js';
import { ChessEngine } from '../chess/ChessEngine.js';
import { BoardState, occupancyDiff } from '../board/BoardState.js';
import { SimulatedHardwareController } from '../hardware/HardwareController.js';
import { CalibrationManager } from '../sensors/CalibrationManager.js';
import { SensorManager } from '../sensors/SensorManager.js';
import { MoveDetector } from '../move_detector/MoveDetector.js';
import { ReplicationManager } from '../replication/ReplicationManager.js';
import { MQTTManager } from '../mqtt/MQTTManager.js';
import { TOPICS, moveMessage, validateMessage } from '../mqtt/ProtocolSchema.js';
import { DisplayManager } from '../displays/DisplayManager.js';

export const STATES = Object.freeze([
  'WAIT_GAME', 'WAIT_REMOTE_MOVE', 'VALIDATE_REMOTE_MESSAGE', 'PREPARE_REMOTE_REPLICATION',
  'SHOW_REMOTE_MOVE', 'REPLICATE_REMOTE_MOVE', 'VERIFY_REMOTE_MOVE', 'ERROR_CORRECTION',
  'LOCAL_TURN', 'DETECT_LOCAL_MOVE', 'VALIDATE_LOCAL_MOVE', 'LOCAL_ERROR',
  'PUBLISH_LOCAL_MOVE', 'GAME_OVER',
]);

export class SmartChessboardController {
  constructor(options = {}) {
    this.config = options.config ?? loadConfig(options);
    this.engine = new ChessEngine(options.initialFen);
    const initial = options.initialOccupancy ?? this.engine.boardOccupancy();
    this.hardware = options.hardware ?? new SimulatedHardwareController({ occupied: Object.keys(initial).filter(square => initial[square]) });
    this.board = new BoardState({ engine: this.engine, occupancy: initial });
    this.calibration = new CalibrationManager(this.config.calibration);
    this.sensors = new SensorManager({ hardware: this.hardware, calibration: this.calibration });
    this.detector = new MoveDetector();
    this.replication = new ReplicationManager();
    this.display = new DisplayManager({ hardware: this.hardware });
    this.mqtt = options.mqtt ?? new MQTTManager({ config: this.config, onMessage: message => message && this.receiveMessage(message) });
    this.mqtt.on?.('connect', () => {
      if (!this.board.pendingRemoteMove || !['REPLICATE_REMOTE_MOVE', 'ERROR_CORRECTION'].includes(this.state)) return;
      this.mqtt.publish(TOPICS.sync(this.matchId), {
        event_type: 'resync_request', match_id: this.matchId, expected_seq: this.seq + 1,
      });
    });
    this.state = 'WAIT_GAME';
    this.stateHistory = ['WAIT_GAME'];
    this.seq = 0;
    this.matchId = this.config.MATCH_ID;
    this.playerColor = options.playerColor ?? 'white';
    this.syncPhysicalToFen = options.syncPhysicalToFen ?? false;
    this.peerBoardId = null;
    this.running = false;
    this.lastError = null;
  }
  transition(state) {
    if (!STATES.includes(state)) throw new RangeError(`Unknown state ${state}`);
    this.state = state;
    this.stateHistory.push(state);
    return state;
  }
  async initialize({ connectMqtt = false } = {}) {
    await this.hardware.initialize();
    const occupancy = await this.sensors.prime();
    this.board.setPhysical(occupancy);
    this.board.confirmedPhysicalOccupancy = { ...occupancy };
    this.detector.reset(occupancy);
    if (connectMqtt) await this.mqtt.connect();
    this.transition('WAIT_GAME');
    await this.refreshDisplay();
    return this;
  }
  async startGame({ match_id = this.matchId || 'local-match', player_color = this.playerColor, initial_fen, syncPhysicalToFen = false } = {}) {
    this.matchId = match_id;
    this.playerColor = player_color;
    this.seq = 0;
    this.mqtt.resetConfirmedSeq?.(match_id);
    if (initial_fen) this.engine = new ChessEngine(initial_fen);
    this.board.engine = this.engine;
    this.board.pendingRemoteMove = null;
    this.board.pendingRemoteExpectedFen = null;
    this.replication.clear();
    if (initial_fen && syncPhysicalToFen) {
      const occupancy = this.engine.boardOccupancy();
      this.hardware.setOccupancyMap?.(occupancy);
      const primed = await this.sensors.prime();
      this.board.setPhysical(primed);
      this.board.confirmedPhysicalOccupancy = { ...primed };
    }
    this.board.record('MOVE_CONFIRMED', { initial: true });
    this.detector.reset(this.board.livePhysicalOccupancy);
    this.transition(this.engine.turn === player_color ? 'LOCAL_TURN' : 'WAIT_REMOTE_MOVE');
    await this.refreshDisplay();
    return this;
  }
  async receiveMessage(raw) {
    const previousState = this.state;
    this.transition('VALIDATE_REMOTE_MESSAGE');
    let message;
    try { message = validateMessage(raw); }
    catch (error) { this.lastError = error; this.transition(previousState); return { status: 'ERROR', error }; }
    if (message.event_type === 'game_start') {
      const color = message.white_board_id === this.config.BOARD_ID ? 'white'
        : message.black_board_id === this.config.BOARD_ID ? 'black' : null;
      if (!color || (this.config.MATCH_ID && message.match_id !== this.config.MATCH_ID)) {
        this.transition(previousState);
        return { status: 'IGNORED' };
      }
      this.peerBoardId = color === 'white' ? message.black_board_id : message.white_board_id;
      this.board.record('MESSAGE_RECEIVED', { message });
      await this.startGame({ match_id: message.match_id, player_color: color, initial_fen: message.initial_fen, syncPhysicalToFen: this.syncPhysicalToFen });
      return { status: 'STARTED' };
    }
    if (message.event_type === 'resync_request') {
      if (!this.matches(message.match_id)) { this.transition(previousState); return { status: 'IGNORED' }; }
      this.mqtt.publish(TOPICS.sync(message.match_id), {
        event_type: 'resync_state', match_id: message.match_id, seq: this.seq,
        fen: this.engine.fen, lastMove: this.board.lastConfirmedMove?.uci ?? null,
      });
      this.transition(previousState);
      return { status: 'RESYNC_SENT' };
    }
    if (message.event_type === 'resync_state') {
      const expectedSeq = this.board.pendingRemoteMove?.seq ?? this.seq;
      const expectedFen = this.board.pendingRemoteExpectedFen ?? this.engine.fen;
      if (this.matches(message.match_id) && (message.seq !== expectedSeq || message.fen !== expectedFen)) {
        this.lastError = { reason: 'RESYNC_MISMATCH', remote: message, expectedSeq, expectedFen };
      }
      this.transition(previousState);
      return { status: 'RESYNC_CHECKED' };
    }
    if (message.event_type !== 'move' || !this.matches(message.match_id) || message.board_id === this.config.BOARD_ID) {
      this.transition(previousState);
      return { status: 'IGNORED' };
    }
    if (this.peerBoardId && message.board_id !== this.peerBoardId) {
      this.transition(previousState);
      return { status: 'IGNORED', reason: 'unauthorized_board' };
    }
    if (this.board.pendingRemoteMove?.seq === message.seq) {
      this.transition(previousState);
      return { status: 'IGNORED', reason: 'duplicate' };
    }
    if (message.seq <= this.seq) { this.transition(previousState); return { status: 'IGNORED', reason: 'duplicate' }; }
    if (message.seq !== this.seq + 1) {
      this.lastError = { reason: 'SEQUENCE_GAP', expected: this.seq + 1, received: message.seq };
      this.mqtt.publish(TOPICS.sync(message.match_id), { event_type: 'resync_request', match_id: message.match_id, expected_seq: this.seq + 1 });
      this.transition(previousState);
      return { status: 'ERROR', reason: 'sequence_gap' };
    }
    this.board.record('MESSAGE_RECEIVED', { message });
    const expectedColor = this.playerColor === 'white' ? 'black' : 'white';
    if (message.player_color !== expectedColor || !this.engine.verifyMove(message)) {
      this.lastError = { reason: 'INVALID_REMOTE_MOVE', message };
      this.transition(previousState);
      return { status: 'ERROR', reason: 'Move does not match legal game state' };
    }
    this.transition('PREPARE_REMOTE_REPLICATION');
    const simulated = this.engine.clone();
    simulated.buildMove(message.uci);
    const expected = simulated.boardOccupancy();
    this.board.pendingRemoteMove = message;
    this.board.pendingRemoteExpectedFen = simulated.fen;
    this.board.record('REMOTE_PENDING', { message });
    this.replication.begin(message, expected, this.board.livePhysicalOccupancy);
    this.transition('SHOW_REMOTE_MOVE');
    await this.refreshDisplay();
    this.transition('REPLICATE_REMOTE_MOVE');
    return { status: 'PENDING', step: this.replication.nextStep() };
  }
  matches(matchId) {
    return !this.matchId || matchId === this.matchId;
  }
  async processOccupancy(occupancy, events = []) {
    this.board.setPhysical(occupancy);
    if (['REPLICATE_REMOTE_MOVE', 'ERROR_CORRECTION'].includes(this.state)) {
      const result = this.replication.observe(occupancy);
      if (result.status === 'COMPLETED') {
        this.transition('VERIFY_REMOTE_MOVE');
        const message = this.board.pendingRemoteMove;
        this.engine.buildMove(message.uci);
        this.seq = message.seq;
        this.mqtt.recordConfirmedSeq?.(this.matchId, this.seq);
        this.board.confirmedPhysicalOccupancy = { ...occupancy };
        this.board.lastConfirmedMove = message;
        this.board.pendingRemoteMove = null;
        this.board.pendingRemoteExpectedFen = null;
        this.board.record('REMOTE_REPLICATED');
        this.board.record('MOVE_CONFIRMED');
        this.detector.reset(occupancy);
        this.transition(this.engine.isGameOver() ? 'GAME_OVER' : this.engine.turn === this.playerColor ? 'LOCAL_TURN' : 'WAIT_REMOTE_MOVE');
        await this.refreshDisplay();
        return result;
      }
      if (result.status === 'ERROR') {
        this.lastError = result;
        this.board.record('INCONSISTENCY_DETECTED', result);
        this.transition('ERROR_CORRECTION');
        await this.display.showReplicationError(result.errorSquare, result.expectedSquare);
        return result;
      }
      this.transition('REPLICATE_REMOTE_MOVE');
      await this.display.showStep(result.step);
      return result;
    }
    if (this.state === 'LOCAL_ERROR') {
      if (!occupancyDiff(occupancy, this.board.confirmedPhysicalOccupancy).length) {
        this.detector.reset(occupancy);
        this.transition('LOCAL_TURN');
        await this.refreshDisplay();
        return { status: 'RESTORED' };
      }
      return { status: 'ERROR' };
    }
    if (['WAIT_GAME', 'WAIT_REMOTE_MOVE', 'SHOW_REMOTE_MOVE', 'GAME_OVER'].includes(this.state)) return { status: 'BLOCKED' };
    if (this.state !== 'LOCAL_TURN' && this.state !== 'DETECT_LOCAL_MOVE') return { status: 'BLOCKED' };
    this.transition('DETECT_LOCAL_MOVE');
    const detected = this.detector.observe(events, occupancy, this.engine);
    this.detector.pendingHint = detected.status === 'INCOMPLETE' ? detected.hint ?? detected.candidates?.[0] ?? 'COMPLETAR MOVIMIENTO' : null;
    if (detected.status === 'CANCELED') { this.detector.pendingHint = null; this.transition('LOCAL_TURN'); await this.refreshDisplay(); return detected; }
    if (detected.status === 'NONE') return detected;
    if (detected.status === 'INCOMPLETE') { await this.refreshDisplay(); return detected; }
    if (detected.status === 'ILLEGAL') {
      this.lastError = detected;
      this.transition('LOCAL_ERROR');
      await this.display.showLocalError('MOVIMIENTO ILEGAL', detected.restoreSquare ?? detected.changes?.[0]?.square);
      return detected;
    }
    this.transition('VALIDATE_LOCAL_MOVE');
    if (!this.engine.validate(detected.uci)) {
      this.transition('LOCAL_ERROR');
      return { status: 'ILLEGAL' };
    }
    this.transition('PUBLISH_LOCAL_MOVE');
    const data = this.engine.buildMove(detected.uci);
    this.seq++;
    this.mqtt.recordConfirmedSeq?.(this.matchId, this.seq);
    const message = moveMessage({ match_id: this.matchId, seq: this.seq, board_id: this.config.BOARD_ID, player_color: this.playerColor, ...data });
    this.board.record('LOCAL_VALIDATED', { message });
    this.mqtt.publishMove(message);
    this.board.record('LOCAL_PUBLISHED', { message });
    this.board.lastConfirmedMove = message;
    this.board.confirmedPhysicalOccupancy = { ...occupancy };
    this.board.record('MOVE_CONFIRMED');
    this.transition(this.engine.isGameOver() ? 'GAME_OVER' : 'WAIT_REMOTE_MOVE');
    await this.refreshDisplay();
    return { status: 'PUBLISHED', message };
  }
  async tickSensors() {
    const occupancy = await this.sensors.scan();
    return this.processOccupancy(occupancy, this.sensors.drainEvents());
  }
  async simulateLift(square) {
    this.hardware.setSquare(square, false);
    let result;
    for (let index = 0; index < this.sensors.filterWindow; index++) {
      result = await this.tickSensors();
      if (['PUBLISHED', 'COMPLETED', 'CANCELED', 'ERROR', 'RESTORED'].includes(result.status)) break;
    }
    return result;
  }
  async simulatePlace(square) {
    this.hardware.setSquare(square, true);
    let result;
    for (let index = 0; index < this.sensors.filterWindow; index++) {
      result = await this.tickSensors();
      if (['PUBLISHED', 'COMPLETED', 'CANCELED', 'ERROR', 'RESTORED'].includes(result.status)) break;
    }
    return result;
  }
  async simulateMove(from, to, promotion) {
    if (promotion) this.setPromotionPiece(promotion);
    await this.simulateLift(from);
    return this.simulatePlace(to);
  }
  setPromotionPiece(piece) {
    this.detector.setPromotionPiece(piece);
  }
  async refreshDisplay() {
    if (this.state === 'LOCAL_TURN') return this.display.showLocalTurn(this.playerColor, Math.ceil(this.seq / 2), this.engine.isCheck());
    if (this.state === 'GAME_OVER') return this.display.showGameOver('PARTIDA FINALIZADA', this.engine.turn === 'white' ? 'black' : 'white');
    if (['WAIT_GAME', 'WAIT_REMOTE_MOVE'].includes(this.state)) {
      return this.display.showConnectionStatus({ wifiConnected: true, mqttConnected: this.mqtt.connected, matchId: this.matchId, boardId: this.config.BOARD_ID, color: this.playerColor, turn: this.engine.turn });
    }
    if (this.state === 'DETECT_LOCAL_MOVE' && this.detector.pendingHint) return this.display.showGuidance(this.detector.pendingHint);
    return this.display.showStep(this.replication.nextStep());
  }
  getBoardView() {
    const diagnostics = this.sensors.diagnostics();
    return {
      status: this.getStatus(),
      displays: { oledFrom: [...this.display.lines.first], oledTo: [...this.display.lines.second] },
      logicalPieces: Object.fromEntries(this.engine.chess.board().flatMap((rank, row) => rank.map((piece, column) => [`${'abcdefgh'[column]}${8 - row}`, piece ? `${piece.color === 'w' ? 'w' : 'b'}${piece.type}` : null]))),
      physicalOccupancy: { ...this.board.livePhysicalOccupancy },
      confirmedPhysicalOccupancy: { ...this.board.confirmedPhysicalOccupancy },
      discrepancies: this.board.diff(),
      replicationStep: this.replication.nextStep(),
      pendingRemoteMove: this.board.pendingRemoteMove,
      lastConfirmedMove: this.board.lastConfirmedMove,
      stateHistory: this.stateHistory.slice(-30),
      auditLog: this.board.auditLog.slice(-40),
      promotionPiece: this.detector.promotion,
      sensorSummary: { lastScanUs: diagnostics.lastScanUs, faultySquares: diagnostics.faultySquares },
    };
  }
  getStatus() {
    return {
      state: this.state,
      match_id: this.matchId,
      player_color: this.playerColor,
      turn: this.engine.turn,
      fen: this.engine.fen,
      connected: this.mqtt.connected,
      seq: this.seq,
      pendingRemoteMove: this.board.pendingRemoteMove,
    };
  }
  getDiagnostics() {
    return {
      status: this.getStatus(),
      sensor: this.sensors.diagnostics(),
      stateHistory: [...this.stateHistory],
      auditLog: [...this.board.auditLog],
      lastError: this.lastError,
    };
  }
  async close() {
    this.mqtt.close();
    await this.hardware.close();
    this.running = false;
  }
}

export default SmartChessboardController;
