import { config } from '../configuration/config.js';
import { SmartChessboardController } from './SmartChessboardController.js';
const board = new SmartChessboardController({ config });
await board.initialize({ connectMqtt: Boolean(config.MQTT_HOST) });
if (config.MATCH_ID) await board.startGame();
console.log(`Smart chessboard ${config.BOARD_ID}: ${board.state}`);
const timer = setInterval(() => board.tickSensors().catch(error => console.error(error)), config.timing.scanIntervalMs);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    clearInterval(timer);
    await board.close();
    process.exit(0);
  });
}
