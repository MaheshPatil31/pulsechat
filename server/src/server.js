const http = require('http');
const { createAdapter } = require('@socket.io/redis-adapter');
const app = require('./app');
const env = require('./config/env');
const connectDB = require('./config/db');
const { createRedisClient } = require('./config/redis');
const initSocket = require('./sockets');

const start = async () => {
  await connectDB();

  const pubClient = createRedisClient();
  const subClient = pubClient.duplicate();
  pubClient.on('error', (err) => console.error('Redis pub error:', err.message));
  subClient.on('error', (err) => console.error('Redis sub error:', err.message));
  await Promise.all([pubClient.connect(), subClient.connect()]);
  console.log('Redis connected');

  const server = http.createServer(app);
  const io = initSocket(server, {
    adapter: createAdapter(pubClient, subClient),
    redisClient: pubClient,
  });
  app.set('io', io);

  server.listen(env.PORT, () => {
    console.log(`Server listening on port ${env.PORT}`);
  });
};

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
