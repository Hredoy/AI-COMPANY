import { Redis } from 'ioredis';
import { makeVerifier } from './auth';
import { Bus } from './bus';
import { loadConfig, loadRootEnv } from './config';
import { Engine } from './engine';
import { createOfficeServer } from './server';
import { RedisStore } from './store';

loadRootEnv();
const cfg = loadConfig();
const log = (m: string) => console.log(`${new Date().toISOString()} office-state ${m}`);

const redisOpts = { host: cfg.redis.host, port: cfg.redis.port, password: cfg.redis.password };
const redis = new Redis(redisOpts);
const store = new RedisStore(redis, cfg.prefix);
const engine = new Engine(store);
const server = createOfficeServer({ engine, verifyToken: makeVerifier(cfg.apiUrl), host: cfg.host });
const bus = new Bus({ redis: new Redis(redisOpts), stream: cfg.stream, store, handler: (ev) => engine.apply(ev).then((s) => s !== null), log });

const port = await server.listen(cfg.port);
await bus.start();
log(`listening on ${cfg.host}:${port}, stream=${cfg.stream}, lease=${cfg.leaseSeconds}s`);

const sweeper = setInterval(() => {
  engine.sweep(Date.now(), cfg.leaseSeconds * 1000).then((c) => c.length && log(`lease expired for ${c.map((s) => s.employee_id).join(', ')}`)).catch((e) => log(`sweep failed: ${e.message}`));
}, cfg.sweepSeconds * 1000);

const stop = async () => {
  clearInterval(sweeper);
  await bus.stop();
  await server.close();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
