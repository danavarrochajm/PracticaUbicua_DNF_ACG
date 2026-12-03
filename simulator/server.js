import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer, connect as connectNet } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import mqtt from 'mqtt';
import Aedes from 'aedes';
import { SmartChessboardController } from '../src/main/SmartChessboardController.js';
import { TOPICS, gameStartMessage } from '../src/mqtt/ProtocolSchema.js';

const root = path.dirname(fileURLToPath(import.meta.url));
async function brokerReachable(host, port, timeoutMs = 700) {
  return new Promise(resolve => {
    const socket = connectNet({ host, port });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function publish(client, topic, message) {
  return new Promise((resolve, reject) => client.publish(topic, JSON.stringify(message), { qos: 1 }, error => error ? reject(error) : resolve()));
}

export async function createSimulatorServer(options = {}) {
  const host = options.mqttHost ?? process.env.MQTT_HOST ?? '127.0.0.1';
  let mqttPort = Number(options.mqttPort ?? process.env.MQTT_PORT ?? 1883);
  const httpPort = Number(options.httpPort ?? process.env.SIMULATOR_HTTP_PORT ?? 3000);
  const matchId = options.matchId ?? process.env.MATCH_ID ?? 'mesa_01';
  const useEmbedded = (options.useEmbeddedBroker ?? process.env.USE_EMBEDDED_BROKER) !== 'false';
  let broker = null;
  let brokerServer = null;
  if (mqttPort === 0 || !(await brokerReachable(host, mqttPort))) {
    if (!useEmbedded) throw new Error(`MQTT broker unavailable at ${host}:${mqttPort}`);
    broker = Aedes();
    brokerServer = createNetServer(broker.handle);
    await new Promise((resolve, reject) => {
      brokerServer.once('error', reject);
      brokerServer.listen(mqttPort, host, resolve);
    });
    mqttPort = brokerServer.address().port;
  }

  const boards = {
    tablero_A: new SmartChessboardController({ config: { BOARD_ID: 'tablero_A', MATCH_ID: '', MQTT_HOST: host, MQTT_PORT: mqttPort, MQTT_QOS: 1, MQTT_USE_WILDCARDS: true, calibration: {}, timing: { reconnectPeriodMs: 300 } }, playerColor: 'white', syncPhysicalToFen: true }),
    tablero_B: new SmartChessboardController({ config: { BOARD_ID: 'tablero_B', MATCH_ID: '', MQTT_HOST: host, MQTT_PORT: mqttPort, MQTT_QOS: 1, MQTT_USE_WILDCARDS: true, calibration: {}, timing: { reconnectPeriodMs: 300 } }, playerColor: 'black', syncPhysicalToFen: true }),
  };
  const traffic = [];
  const observer = mqtt.connect(`mqtt://${host}:${mqttPort}`, { reconnectPeriod: 300 });
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(root, 'public')));
  const httpServer = createHttpServer(app);
  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', socket => socket.send(JSON.stringify(snapshot())));
  const broadcast = () => {
    const payload = JSON.stringify(snapshot());
    for (const socket of wss.clients) if (socket.readyState === 1) socket.send(payload);
  };
  const snapshot = () => ({
    boards: Object.fromEntries(Object.entries(boards).map(([id, board]) => [id, board.getBoardView()])),
    broker: { host, port: mqttPort, embedded: Boolean(broker), connected: observer.connected },
    matchId,
    sync: Object.values(boards).map(board => ({ fen: board.engine.fen, seq: board.seq, physical: board.board.diff().length ? 64 - board.board.diff().length : 64, total: 64, occupied: Object.values(board.board.livePhysicalOccupancy).filter(Boolean).length })),
    mqttLog: traffic.slice(-100),
  });
  const remember = (topic, raw) => {
    let packet;
    try { packet = JSON.parse(raw.toString()); } catch { packet = raw.toString(); }
    traffic.push({ topic, packet, timestamp: Date.now() });
    if (traffic.length > 200) traffic.shift();
    broadcast();
  };
  observer.on('connect', () => { observer.subscribe('chess/match/#'); broadcast(); });
  observer.on('message', (topic, payload) => remember(topic, payload));
  observer.on('close', broadcast);
  for (const board of Object.values(boards)) {
    await board.initialize({ connectMqtt: true });
    board.mqtt.on('connect', broadcast);
    board.mqtt.on('close', broadcast);
    board.mqtt.on('message', broadcast);
  }

  const findBoard = (req, res) => {
    const board = boards[req.params.id];
    if (!board) res.status(404).json({ error: `Unknown board: ${req.params.id}` });
    return board;
  };
  const route = handler => async (req, res) => {
    try { const result = await handler(req, res); if (!res.headersSent) res.json(result ?? { ok: true }); broadcast(); }
    catch (error) { res.status(400).json({ error: error.message }); }
  };
  app.get('/api/state', (_req, res) => res.json(snapshot()));
  app.get('/api/boards/:id/diagnostics', (req, res) => {
    const board = findBoard(req, res);
    if (board) {
      const diagnostics = board.getDiagnostics().sensor;
      res.json({ ...diagnostics, sensors: diagnostics.sensors.map(sensor => ({ ...sensor, mux: sensor.mux + 1 })) });
    }
  });
  app.post('/api/match/start', route(async req => {
    const id = req.body.match_id ?? matchId;
    const initialFen = req.body.initial_fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const message = gameStartMessage({ match_id: id, white_board_id: 'tablero_A', black_board_id: 'tablero_B', time_control_sec: req.body.time_control_sec ?? 600, initial_fen: initialFen });
    await publish(observer, TOPICS.state(id), message);
    return message;
  }));
  app.post('/api/match/reset', route(async req => {
    const id = req.body.match_id ?? matchId;
    const initialFen = req.body.initial_fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const message = gameStartMessage({ match_id: id, white_board_id: 'tablero_A', black_board_id: 'tablero_B', time_control_sec: req.body.time_control_sec ?? 600, initial_fen: initialFen });
    await publish(observer, TOPICS.state(id), message);
    return message;
  }));
  for (const action of ['lift', 'place', 'toggle', 'move', 'promotion', 'error-demo', 'restore']) {
    app.post(`/api/boards/:id/${action}`, route(async (req, res) => {
      const board = findBoard(req, res);
      if (!board) return;
      const { square, from, to, piece } = req.body;
      if (action === 'lift') return board.simulateLift(square);
      if (action === 'place') return board.simulatePlace(square);
      if (action === 'move') return board.simulateMove(from, to, req.body.promotion);
      if (action === 'promotion') return board.setPromotionPiece(piece);
      if (action === 'toggle') return board.board.livePhysicalOccupancy[square] ? board.simulateLift(square) : board.simulatePlace(square);
      if (action === 'error-demo') {
        const step = board.replication.nextStep();
        if (!step) throw new Error('No remote replication is pending');
        const preferred = step.from === 'e2' && step.to === 'e4' && !board.board.livePhysicalOccupancy.e3 ? 'e3' : null;
        const wrongSquare = preferred ?? Object.keys(board.board.livePhysicalOccupancy).find(
          sq => !board.board.livePhysicalOccupancy[sq] && sq !== step.to && sq !== step.from,
        );
        if (!wrongSquare) throw new Error('No empty square available for error demo');
        if (step.type === 'move' && board.board.livePhysicalOccupancy[step.from]) {
          await board.simulateLift(step.from);
        }
        return board.simulatePlace(wrongSquare);
      }
      if (action === 'restore') {
        for (const [at, occupied] of Object.entries(board.board.confirmedPhysicalOccupancy)) {
          board.hardware.setSquare(at, occupied);
        }
        let result;
        for (let i = 0; i < board.sensors.filterWindow; i++) {
          result = await board.tickSensors();
        }
        return result;
      }
    }));
  }
  app.post('/api/boards/:id/mqtt/:action', route(async (req, res) => {
    const board = findBoard(req, res);
    if (!board) return;
    if (req.params.action === 'disconnect') board.mqtt.disconnect();
    else if (req.params.action === 'reconnect') await board.mqtt.reconnect();
    else return res.status(404).json({ error: 'Unknown MQTT action' });
  }));
  await new Promise((resolve, reject) => httpServer.once('error', reject).listen(httpPort, options.httpHost ?? '127.0.0.1', resolve));
  const address = httpServer.address();
  let closed = false;
  return {
    app, httpServer, wss, boards, observer, broker: { embedded: Boolean(broker), host, port: mqttPort },
    address, httpPort: address.port, mqttPort, snapshot,
    async close() {
      if (closed) return;
      closed = true;
      observer.end(true);
      await Promise.all(Object.values(boards).map(board => board.close()));
      await new Promise(resolve => wss.close(resolve));
      await new Promise(resolve => httpServer.close(resolve));
      if (brokerServer) await new Promise(resolve => brokerServer.close(resolve));
      if (broker) await new Promise(resolve => broker.close(resolve));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createSimulatorServer().then(server => {
    console.log(`Dual-board simulator: http://127.0.0.1:${server.address.port}`);
    console.log(`MQTT broker: ${server.broker.host}:${server.broker.port}${server.broker.embedded ? ' (embedded Aedes)' : ' (external)'}`);
    const stop = async () => { await server.close(); process.exit(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
