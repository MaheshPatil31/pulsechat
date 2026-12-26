const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');
const User = require('../../src/models/User');
const Room = require('../../src/models/Room');
const roomService = require('../../src/services/room.service');
const messageService = require('../../src/services/message.service');
const ephemeralService = require('../../src/services/ephemeral.service');
const userService = require('../../src/services/user.service');
const {
  parseArgs,
  evaluateThresholds,
  buildJsonReport,
  main,
} = require('../../../loadtest/loadtest');

const silentLogger = {
  log: () => {},
  error: () => {},
};

describe('Load-Test Threshold Flags & Evaluation', () => {
  describe('parseArgs', () => {
    it('keeps default return shape unchanged when optional threshold/json flags are omitted', () => {
      expect(parseArgs([])).toEqual({
        baseUrl: 'http://localhost:4000',
        numClients: 50,
        msgsPerClient: 20,
        mode: 'mongo',
        keepData: false,
      });
    });

    it('parses --json-out, --max-errors, --max-p95, and --min-throughput flags', () => {
      expect(
        parseArgs([
          '--mode',
          'ephemeral',
          '--json-out',
          'results/out.json',
          '--max-errors',
          '0',
          '--max-p95',
          '500',
          '--min-throughput',
          '100.5',
        ])
      ).toEqual({
        baseUrl: 'http://localhost:4000',
        numClients: 50,
        msgsPerClient: 20,
        mode: 'ephemeral',
        keepData: false,
        jsonOut: 'results/out.json',
        maxErrors: 0,
        maxP95: 500,
        minThroughput: 100.5,
      });

      expect(
        parseArgs([
          '--json-out=report.json',
          '--max-errors=2',
          '--max-p95=250.5',
          '--min-throughput=75',
        ])
      ).toMatchObject({
        jsonOut: 'report.json',
        maxErrors: 2,
        maxP95: 250.5,
        minThroughput: 75,
      });
    });

    it('throws on invalid or missing threshold/json flag values', () => {
      expect(() => parseArgs(['--json-out'])).toThrow(/Invalid --json-out/);
      expect(() => parseArgs(['--json-out', '--mode', 'mongo'])).toThrow(/Invalid --json-out/);
      expect(() => parseArgs(['--max-errors', '-1'])).toThrow(/Invalid --max-errors/);
      expect(() => parseArgs(['--max-errors', '1.5'])).toThrow(/Invalid --max-errors/);
      expect(() => parseArgs(['--max-errors', 'abc'])).toThrow(/Invalid --max-errors/);
      expect(() => parseArgs(['--max-errors'])).toThrow(/Invalid --max-errors/);
      expect(() => parseArgs(['--max-p95', '-5'])).toThrow(/Invalid --max-p95/);
      expect(() => parseArgs(['--max-p95', 'NaN'])).toThrow(/Invalid --max-p95/);
      expect(() => parseArgs(['--min-throughput', '-1'])).toThrow(/Invalid --min-throughput/);
      expect(() => parseArgs(['--min-throughput', 'fast'])).toThrow(/Invalid --min-throughput/);
    });
  });

  describe('evaluateThresholds', () => {
    it('passes when no thresholds are configured (default behavior unchanged)', () => {
      const evaluation = evaluateThresholds({
        errors: 5,
        p95: 5000,
        throughput: 1,
        acked: 10,
        elapsedSec: 10,
      });
      expect(evaluation).toEqual({ passed: true, violations: [] });
    });

    it('passes when metrics meet or equal exact threshold boundaries', () => {
      const evaluation = evaluateThresholds(
        { errors: 0, p95: 500, throughput: 100, acked: 1000, elapsedSec: 10 },
        { maxErrors: 0, maxP95: 500, minThroughput: 100 }
      );
      expect(evaluation).toEqual({ passed: true, violations: [] });
    });

    it('fails when errors exceed --max-errors', () => {
      const evaluation = evaluateThresholds(
        { errors: 1, p95: 50, throughput: 500, acked: 999, elapsedSec: 2 },
        { maxErrors: 0 }
      );
      expect(evaluation.passed).toBe(false);
      expect(evaluation.violations).toHaveLength(1);
      expect(evaluation.violations[0]).toMatch(/errors \(1\) exceeded --max-errors \(0\)/);
    });

    it('fails when p95 exceeds --max-p95', () => {
      const evaluation = evaluateThresholds(
        { errors: 0, p95: 501.25, throughput: 500, acked: 1000, elapsedSec: 2 },
        { maxP95: 500 }
      );
      expect(evaluation.passed).toBe(false);
      expect(evaluation.violations).toHaveLength(1);
      expect(evaluation.violations[0]).toMatch(/p95 latency \(501\.25 ms\) exceeded --max-p95 \(500 ms\)/);
    });

    it('fails when throughput falls below --min-throughput', () => {
      const evaluation = evaluateThresholds(
        { errors: 0, p95: 100, throughput: 99.4, acked: 994, elapsedSec: 10 },
        { minThroughput: 100 }
      );
      expect(evaluation.passed).toBe(false);
      expect(evaluation.violations).toHaveLength(1);
      expect(evaluation.violations[0]).toMatch(
        /throughput \(99\.4 msg\/s\) was below --min-throughput \(100 msg\/s\)/
      );
    });

    it('reports all violations when multiple thresholds fail together', () => {
      const evaluation = evaluateThresholds(
        { errors: 3, p95: 800, throughput: 40, acked: 400, elapsedSec: 10 },
        { maxErrors: 0, maxP95: 500, minThroughput: 100 }
      );
      expect(evaluation.passed).toBe(false);
      expect(evaluation.violations).toHaveLength(3);
    });
  });

  describe('main CLI orchestration & JSON output', () => {
    let tmpDir;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadtest-threshold-'));
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('writes machine-readable JSON and returns exitCode 0 when passing', async () => {
      const outPath = path.join(tmpDir, 'nested', 'mongo.json');
      const fakeRunner = jest.fn().mockResolvedValue({
        mode: 'mongo',
        errors: 0,
        p95: 120.456,
        throughput: 250.789,
        acked: 1000,
        elapsedSec: 3.9874,
        cleanup: { skipped: false, roomDeleted: true, usersDeleted: 51, usersTotal: 51, errors: [] },
      });

      const { exitCode, evaluation } = await main(
        [
          '--mode',
          'mongo',
          '--max-errors',
          '0',
          '--max-p95',
          '500',
          '--min-throughput',
          '100',
          '--json-out',
          outPath,
        ],
        { runLoadTest: fakeRunner, logger: silentLogger }
      );

      expect(exitCode).toBe(0);
      expect(evaluation.passed).toBe(true);

      const saved = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      expect(saved).toEqual({
        mode: 'mongo',
        errors: 0,
        p95: 120.46,
        throughput: 250.79,
        acked: 1000,
        elapsed: 3.987,
        passed: true,
        violations: [],
      });
    });

    it('writes JSON report and returns exitCode 1 when thresholds fail', async () => {
      const outPath = path.join(tmpDir, 'fail.json');
      const errorsLogged = [];
      const logger = {
        log: () => {},
        error: (msg) => errorsLogged.push(msg),
      };
      const fakeRunner = jest.fn().mockResolvedValue({
        mode: 'ephemeral',
        errors: 2,
        p95: 650,
        throughput: 80,
        acked: 998,
        elapsedSec: 12.475,
        cleanup: { skipped: false, roomDeleted: true, usersDeleted: 51, usersTotal: 51, errors: [] },
      });

      const { exitCode, evaluation } = await main(
        [
          '--mode',
          'ephemeral',
          '--max-errors',
          '0',
          '--max-p95',
          '500',
          '--min-throughput',
          '100',
          '--json-out',
          outPath,
        ],
        { runLoadTest: fakeRunner, logger }
      );

      expect(exitCode).toBe(1);
      expect(evaluation.passed).toBe(false);
      expect(evaluation.violations).toHaveLength(3);
      expect(errorsLogged).toHaveLength(3);

      const saved = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      expect(saved).toMatchObject({
        mode: 'ephemeral',
        errors: 2,
        p95: 650,
        throughput: 80,
        acked: 998,
        elapsed: 12.475,
        passed: false,
      });
      expect(saved.violations).toHaveLength(3);
    });

    it('returns exitCode 1 when thresholds pass but cleanup has errors', async () => {
      const fakeRunner = jest.fn().mockResolvedValue({
        mode: 'mongo',
        errors: 0,
        p95: 20,
        throughput: 500,
        acked: 100,
        elapsedSec: 0.2,
        cleanup: {
          skipped: false,
          roomDeleted: false,
          usersDeleted: 0,
          usersTotal: 2,
          errors: ['Failed to delete room'],
        },
      });

      const { exitCode, evaluation } = await main(['--max-errors', '0'], {
        runLoadTest: fakeRunner,
        logger: silentLogger,
      });

      expect(evaluation.passed).toBe(true);
      expect(exitCode).toBe(1);
    });

    it('buildJsonReport computes throughput when omitted from result', () => {
      const report = buildJsonReport({
        mode: 'mongo',
        errors: 0,
        p95: 42.1,
        acked: 200,
        elapsedSec: 2,
      });
      expect(report).toMatchObject({
        mode: 'mongo',
        errors: 0,
        p95: 42.1,
        throughput: 100,
        acked: 200,
        elapsed: 2,
        passed: true,
        violations: [],
      });
    });
  });

  describe('cleanup before non-zero exit on threshold violation', () => {
    let server;
    let io;
    let redis;
    let baseUrl;
    let tmpDir;

    beforeAll((done) => {
      redis = new RedisMock();
      server = http.createServer(app);
      io = initSocket(server, { redisClient: redis });
      messageService.setCacheRedis(redis);
      app.set('io', io);
      server.listen(0, () => {
        baseUrl = `http://localhost:${server.address().port}`;
        done();
      });
    });

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadtest-cleanup-exit-'));
    });

    afterEach(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await redis.flushall();
    });

    afterAll((done) => {
      app.set('io', null);
      roomService.setCacheRedis(null);
      messageService.setCacheRedis(null);
      ephemeralService.setRedis(null);
      userService.setRedis(null);
      io?.close();
      server.close(done);
    });

    it('cleans up temporary room and users even when thresholds fail and returns exitCode 1', async () => {
      const outPath = path.join(tmpDir, 'mongo-threshold-fail.json');

      const { result, evaluation, exitCode } = await main(
        [
          '--url',
          baseUrl,
          '--clients',
          '2',
          '--messages',
          '2',
          '--mode',
          'mongo',
          '--min-throughput',
          '99999999',
          '--json-out',
          outPath,
        ],
        { logger: silentLogger }
      );

      expect(exitCode).toBe(1);
      expect(evaluation.passed).toBe(false);
      expect(result.acked).toBe(4);
      expect(result.cleanup).toMatchObject({
        skipped: false,
        roomDeleted: true,
        usersDeleted: 3,
        usersTotal: 3,
        errors: [],
      });

      // Verify cleanup actually cleared MongoDB records
      expect(await User.countDocuments()).toBe(0);
      expect(await Room.countDocuments()).toBe(0);

      // Verify machine-readable JSON was written despite failure
      const report = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      expect(report).toMatchObject({
        mode: 'mongo',
        errors: 0,
        acked: 4,
        passed: false,
      });
      expect(typeof report.p95).toBe('number');
      expect(typeof report.throughput).toBe('number');
      expect(typeof report.elapsed).toBe('number');
    });
  });
});
