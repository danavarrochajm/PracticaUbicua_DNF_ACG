import { HARDWARE_PINS } from '../configuration/hardware_pins.js';

export class DisplayManager {
  constructor({ hardware } = {}) {
    this.hardware = hardware;
    this.status = 'DESCONECTADO';
    this.lines = { first: [], second: [] };
  }
  async render(first, second) {
    this.lines = { first: [...first], second: [...second] };
    await Promise.all([
      this.hardware?.showOLED(HARDWARE_PINS.oled.DESDE, this.lines.first),
      this.hardware?.showOLED(HARDWARE_PINS.oled.HASTA, this.lines.second),
    ]);
    return this.lines;
  }
  showConnectionStatus({ wifiConnected, mqttConnected, matchId, boardId, color, turn }) {
    this.status = mqttConnected ? 'CONECTADO' : 'DESCONECTADO';
    return this.render(['ESTADO', `MQTT ${this.status}`, `WiFi ${wifiConnected ? 'OK' : 'OFF'}`, matchId, boardId], [color?.toUpperCase() ?? '', `TURNO ${turn ?? ''}`]);
  }
  showRemoteMove(from, to, { promotedTo, stepLabel } = {}) {
    return this.render(['DESDE', from, ...(promotedTo ? [`PROMO ${promotedTo}`] : []), ...(stepLabel ? [stepLabel] : [])], ['HASTA', to]);
  }
  showCaptureRemoval(square) {
    return this.render(['RETIRAR', `PIEZA ${square}`], ['ESPERAR']);
  }
  showReplicationError(errorSquare, expectedSquare) {
    return this.render(['ERROR', `CASILLA ${errorSquare}`], ['ESPERADO', expectedSquare]);
  }
  showLocalTurn(color = '', moveNumber = 0, isCheck = false) {
    return this.render(['TU TURNO', color.toUpperCase(), `JUGADA ${moveNumber}`, ...(isCheck ? ['JAQUE'] : [])], ['MOVER', 'PIEZA']);
  }
  showGuidance(hint) {
    return this.render(['MOVIMIENTO', 'INCOMPLETO'], [hint]);
  }
  showLocalError(reason, restoreSquare) {
    return this.render(['ERROR', reason, 'RESTAURAR'], [restoreSquare ?? '?']);
  }
  showGameOver(reason = 'PARTIDA FINALIZADA', winner = '') {
    return this.render([reason, winner], ['FIN']);
  }
  showStep(step) {
    if (!step) return this.render(['ESPERAR'], ['ESPERAR']);
    if (step.type === 'remove') return this.showCaptureRemoval(step.square);
    return this.showRemoteMove(step.from, step.to);
  }
  connection(value) {
    this.status = value ? 'CONECTADO' : 'DESCONECTADO';
  }
  localTurn(color, moveNumber, isCheck) {
    return this.showLocalTurn(color, moveNumber, isCheck);
  }
  localError(square = '?') {
    return this.showLocalError('MOVIMIENTO', square);
  }
  gameOver(reason, winner) {
    return this.showGameOver(reason, winner);
  }
}

export default DisplayManager;
