import net from 'node:net';
import aedesFactory from 'aedes';

export async function startBroker() {
  if (process.env.MQTT_TEST_HOST) {
    return {
      available: true,
      host: process.env.MQTT_TEST_HOST,
      port: Number(process.env.MQTT_TEST_PORT ?? 1883),
      async stop() {},
      async restartBroker() {},
    };
  }
  let broker;
  let server;
  let port;
  const start = async (listenPort = 0) => {
    broker = aedesFactory();
    server = net.createServer(broker.handle);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '127.0.0.1', resolve);
    });
    port = server.address().port;
  };
  const stop = async () => {
    if (!server) return;
    const closing = new Promise(resolve => server.close(resolve));
    server.closeAllConnections?.();
    const closed = new Promise(resolve => broker.close(resolve));
    await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 500))]);
    await Promise.race([closing, new Promise(resolve => setTimeout(resolve, 500))]);
    server = null;
    broker = null;
  };
  try { await start(); }
  catch (error) {
    await broker?.close();
    return { available: false, error, host: '127.0.0.1', port: 0, async stop() {}, async restartBroker() {} };
  }
  return {
    available: true, host: '127.0.0.1', get port() { return port; }, stop,
    async restartBroker() {
      const currentPort = port;
      await stop();
      await start(currentPort);
    },
  };
}
