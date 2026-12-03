import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';
import { TOPICS, validateMessage } from './ProtocolSchema.js';

export class MQTTManager extends EventEmitter {
  constructor({ config, onMessage = () => {} } = {}) {
    super();
    this.on('error', () => {});
    this.config = config;
    this.onMessage = onMessage;
    this.client = null;
    this.lastSeq = new Map();
    this.connected = false;
  }
  recordConfirmedSeq(matchId, seq) {
    this.lastSeq.set(matchId, Math.max(this.lastSeq.get(matchId) ?? 0, seq));
  }
  resetConfirmedSeq(matchId, seq = 0) {
    this.lastSeq.set(matchId, seq);
  }
  async connect() {
    if (!this.config?.MQTT_HOST) return false;
    if (this.client?.connected) return true;
    const client = this.client = mqtt.connect(`mqtt://${this.config.MQTT_HOST}:${this.config.MQTT_PORT}`, {
      reconnectPeriod: this.config.timing?.reconnectPeriodMs ?? 1000,
      clean: true,
    });
    client.on('connect', () => {
      this.connected = true;
      const topics = this.config.MATCH_ID
        ? [TOPICS.state(this.config.MATCH_ID), TOPICS.move(this.config.MATCH_ID), TOPICS.sync(this.config.MATCH_ID)]
        : this.config.MQTT_USE_WILDCARDS
          ? ['chess/match/+/state', 'chess/match/+/move', 'chess/match/+/sync']
          : [];
      if (topics.length) client.subscribe(topics, { qos: this.config.MQTT_QOS ?? 1 });
      this.emit('connect');
    });
    client.on('reconnect', () => {
      this.connected = false;
      this.emit('reconnect');
    });
    client.on('close', () => {
      this.connected = false;
      this.emit('close');
    });
    client.on('error', error => {
      this.emit('error', error);
    });
    client.on('message', (topic, payload) => this.receive(topic, payload));
    return new Promise(resolve => {
      if (client.connected) return resolve(true);
      client.once('connect', () => resolve(true));
      client.once('error', () => resolve(false));
    });
  }
  receive(topic, payload) {
    try {
      const message = validateMessage(payload.toString());
      if (message.board_id === this.config.BOARD_ID) return this.ignore(message, 'self');
      if (this.config.MATCH_ID && message.match_id !== this.config.MATCH_ID) return this.ignore(message, 'other_match');
      if (message.event_type === 'move') {
        const previous = this.lastSeq.get(message.match_id) ?? 0;
        if (message.seq <= previous) return this.ignore(message, 'duplicate');
        if (message.seq > previous + 1) {
          this.emit('sequence_gap', { message, expected: previous + 1 });
          this.publish(TOPICS.sync(message.match_id), { event_type: 'resync_request', match_id: message.match_id, expected_seq: previous + 1 });
          return;
        }
      }
      this.onMessage(message, topic);
      this.emit('message', message, topic);
    } catch (error) {
      this.onMessage(null, topic, error);
      this.emit('invalid', error, topic);
    }
  }
  ignore(message, reason) {
    this.emit('ignored', { message, reason });
  }
  publish(topic, message) {
    if (!this.client) return false;
    this.client.publish(topic, JSON.stringify(message), { qos: this.config.MQTT_QOS ?? 1 });
    return true;
  }
  publishMove(message) {
    return this.publish(TOPICS.move(message.match_id), message);
  }
  disconnect() {
    if (!this.client) return;
    this.client.end(true);
    this.client = null;
    this.connected = false;
  }
  reconnect() {
    this.disconnect();
    return this.connect();
  }
  close() {
    this.disconnect();
  }
}

export default MQTTManager;
