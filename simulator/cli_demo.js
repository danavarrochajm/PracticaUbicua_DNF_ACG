import { createServer as createNetServer, connect as connectNet } from 'node:net';
import { pathToFileURL } from 'node:url';
import mqtt from 'mqtt';
import Aedes from 'aedes';
import { SmartChessboardController } from '../src/main/SmartChessboardController.js';
import { TOPICS, gameStartMessage } from '../src/mqtt/ProtocolSchema.js';

const host = process.env.MQTT_HOST ?? '127.0.0.1';
const port = Number(process.env.MQTT_PORT ?? 1883);
const fast = process.argv.includes('--fast');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async predicate => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await pause(20);
  }
  throw new Error('Timed out waiting for MQTT board state');
};
const publish = (client, topic, message) => new Promise((resolve, reject) => client.publish(topic, JSON.stringify(message), { qos: 1 }, error => error ? reject(error) : resolve()));
const reachable = () => new Promise(resolve => {
  const socket = connectNet({ host, port });
  socket.setTimeout(500, () => { socket.destroy(); resolve(false); });
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});

async function run() {
  let broker;
  let brokerServer;
  if (!(await reachable())) {
    if (process.env.USE_EMBEDDED_BROKER === 'false') throw new Error(`No MQTT broker at ${host}:${port}`);
    broker = Aedes();
    brokerServer = createNetServer(broker.handle);
    await new Promise((resolve, reject) => { brokerServer.once('error', reject); brokerServer.listen(port, host, resolve); });
    console.log(`Embedded Aedes broker at ${host}:${port}`);
  }
  const makeBoard = (id, playerColor) => new SmartChessboardController({
    config: { BOARD_ID: id, MATCH_ID: '', MQTT_HOST: host, MQTT_PORT: port, MQTT_QOS: 1, MQTT_USE_WILDCARDS: true, calibration: {}, timing: { reconnectPeriodMs: 300 } },
    playerColor, syncPhysicalToFen: true,
  });
  const white = makeBoard('tablero_A', 'white');
  const black = makeBoard('tablero_B', 'black');
  for (const board of [white, black]) {
    const transition = board.transition.bind(board);
    board.transition = state => {
      const previous = board.state;
      const result = transition(state);
      if (previous !== state) console.log(`[FSM ${board.config.BOARD_ID}] ${previous} → ${state}`);
      return result;
    };
  }
  const observer = mqtt.connect(`mqtt://${host}:${port}`, { reconnectPeriod: 300 });
  observer.on('message', (topic, payload) => console.log(`\nMQTT ${topic}\n${JSON.stringify(JSON.parse(payload.toString()), null, 2)}`));
  await Promise.all([white.initialize({ connectMqtt: true }), black.initialize({ connectMqtt: true })]);
  if (!observer.connected) {
    await new Promise((resolve, reject) => observer.once('connect', resolve).once('error', reject));
  }
  observer.subscribe('chess/match/#');
  const matchId = process.env.MATCH_ID ?? 'mesa_01';
  await publish(observer, TOPICS.state(matchId), gameStartMessage({ match_id: matchId, white_board_id: 'tablero_A', black_board_id: 'tablero_B', time_control_sec: 600 }));
  await waitFor(() => white.state === 'LOCAL_TURN' && black.state === 'WAIT_REMOTE_MOVE');
  const moves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4'];
  const boards = [white, black];
  const printBoard = board => {
    console.log(`\n${board.config.BOARD_ID} · ${board.state} · seq ${board.seq} · ${board.engine.fen}`);
    console.log(`OLED 0x3C: ${board.display.lines.first.join(' | ')}`);
    console.log(`OLED 0x3D: ${board.display.lines.second.join(' | ')}`);
  };
  try {
    for (let index = 0; index < moves.length; index++) {
      const sender = boards[index % 2];
      const receiver = boards[1 - (index % 2)];
      const uci = moves[index];
      console.log(`\n━━ MOVE ${index + 1}/10 · ${uci} ━━`);
      if (index === 9) await sender.simulateLift('d4');
      await sender.simulateLift(uci.slice(0, 2));
      await sender.simulatePlace(uci.slice(2, 4));
      await waitFor(() => receiver.board.pendingRemoteMove?.seq === index + 1);
      printBoard(receiver);
      const step = receiver.replication.nextStep();
      if (index === 0) {
        const emptySquare = Object.keys(receiver.board.livePhysicalOccupancy).find(square => !receiver.board.livePhysicalOccupancy[square] && ![uci.slice(0, 2), uci.slice(2, 4)].includes(square));
        await receiver.simulatePlace(emptySquare);
        console.log(`Injected wrong square ${emptySquare} → ${receiver.state}`);
        await receiver.simulateLift(emptySquare);
        console.log(`Removed wrong square → ${receiver.state}`);
      }
      if (step?.type === 'remove') await receiver.simulateLift(step.square);
      const pendingMoves = receiver.board.pendingRemoteMove.atomic_actions.moves;
      for (const action of pendingMoves) {
        await receiver.simulateLift(action.from);
        await receiver.simulatePlace(action.to);
      }
      await waitFor(() => receiver.seq === index + 1);
      printBoard(sender);
      printBoard(receiver);
      if (!fast) await pause(350);
    }
    if (white.engine.fen !== black.engine.fen) throw new Error('Final FEN mismatch');
    console.log(`\n✓ Final FEN matched · ${white.seq} moves · ${Object.values(white.board.livePhysicalOccupancy).filter(Boolean).length}/64 + ${Object.values(black.board.livePhysicalOccupancy).filter(Boolean).length}/64 sensors`);
  } finally {
    observer.end(true);
    await Promise.all([white.close(), black.close()]);
    if (brokerServer) await new Promise(resolve => brokerServer.close(resolve));
    if (broker) await new Promise(resolve => broker.close(resolve));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run().catch(error => { console.error(error); process.exitCode = 1; });
}
