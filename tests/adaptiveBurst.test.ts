import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AdaptiveConcurrencyController,
  computeAdaptiveStreamBudget,
} from '../src/server/adaptiveBurst.ts';
import {
  buildConfigBackupSnapshot,
  parseAndValidateConfigBackup,
} from '../src/shared/configBackup.ts';
import { diffRuntimeSyncSettings } from '../src/shared/syncRuleMatcher.ts';

function createClock(startMs = Date.UTC(2026, 11, 7, 14, 0, 0)) {
  let currentMs = startMs;
  return {
    now: () => currentMs,
    advance: (ms: number) => {
      currentMs += ms;
    },
  };
}

function feedSamples(
  ctrl: AdaptiveConcurrencyController,
  clock: { advance: (ms: number) => void },
  durationMs: number,
  stepMs: number,
  sampleFactory: () => { totalActiveBps: number; activeWorkers: number; queuedRemaining: number },
) {
  for (let elapsed = 0; elapsed <= durationMs; elapsed += stepMs) {
    ctrl.sampleThroughput(sampleFactory());
    if (elapsed < durationMs) {
      clock.advance(stepMs);
    }
  }
}

test('AdaptiveConcurrencyController: disabled mode stays strictly at baseline workers and chunks', () => {
  const clock = createClock();
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: false,
      baseWorkers: 3,
      maxBurstWorkers: 6,
      configuredChunks: 3,
    },
    { now: clock.now },
  );

  feedSamples(ctrl, clock, 180_000, 1000, () => ({
    totalActiveBps: 5 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 50,
  }));

  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getEffectiveChunkCount(), 3);
  assert.equal(ctrl.getNextBonusStaggerMs(), 0);
  const telemetry = ctrl.getTelemetry();
  assert.equal(telemetry.enabled, false);
  assert.equal(telemetry.phase, 'disabled');
  assert.equal(telemetry.bonusWorkers, 0);
});

test('AdaptiveConcurrencyController: ramps cleanly when each +1 probe yields >= 15% throughput gain', () => {
  const clock = createClock();
  const targetChanges: Array<[number, number]> = [];
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 2,
      maxBurstWorkers: 5,
      configuredChunks: 3,
    },
    {
      now: clock.now,
      random: () => 0.5,
      onTargetChange: (prev, next) => targetChanges.push([prev, next]),
    },
  );

  // Baseline steady at 2 workers -> 2.0 MB/s for 90s triggers probe to 3
  feedSamples(ctrl, clock, 90_000, 5_000, () => ({
    totalActiveBps: 2.0 * 1024 * 1024,
    activeWorkers: ctrl.getEffectiveWorkerLimit(),
    queuedRemaining: 40,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'probing');
  assert.equal(ctrl.getNextBonusStaggerMs(), 1500);

  // Probe window (30s): throughput rises +45% to 2.9 MB/s -> keep 3 workers
  clock.advance(5_000);
  feedSamples(ctrl, clock, 30_000, 5_000, () => ({
    totalActiveBps: 2.9 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 35,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'steady');
  assert.equal(ctrl.getTelemetry().bonusWorkers, 1);

  // Next 90s steady at 3 workers -> probe to 4
  clock.advance(5_000);
  feedSamples(ctrl, clock, 90_000, 5_000, () => ({
    totalActiveBps: 2.9 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 30,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 4);
  assert.equal(ctrl.getTelemetry().phase, 'probing');

  // Probe window (30s): throughput rises +31% to 3.8 MB/s -> keep 4 workers
  clock.advance(5_000);
  feedSamples(ctrl, clock, 30_000, 5_000, () => ({
    totalActiveBps: 3.8 * 1024 * 1024,
    activeWorkers: 4,
    queuedRemaining: 25,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 4);
  assert.equal(ctrl.getTelemetry().phase, 'steady');
  assert.deepEqual(targetChanges, [
    [2, 3],
    [3, 4],
  ]);
});

test('AdaptiveConcurrencyController: steps back and cools down when probe throughput stays flat (< 15%)', () => {
  const clock = createClock();
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 3,
      maxBurstWorkers: 6,
      configuredChunks: 2,
    },
    { now: clock.now },
  );

  // Reach probe at 4 workers
  feedSamples(ctrl, clock, 90_000, 5_000, () => ({
    totalActiveBps: 4.0 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 20,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 4);
  assert.equal(ctrl.getTelemetry().phase, 'probing');

  // During 30s probe, aggregate speed only increases +4% (bandwidth capped upstream)
  clock.advance(5_000);
  feedSamples(ctrl, clock, 30_000, 5_000, () => ({
    totalActiveBps: 4.16 * 1024 * 1024,
    activeWorkers: 4,
    queuedRemaining: 18,
  }));

  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  const tel = ctrl.getTelemetry();
  assert.equal(tel.phase, 'saturated');
  assert.ok(tel.cooldownRemainingMs > 9 * 60_000);

  // During 10m cooldown, stays at baseline 3
  clock.advance(5 * 60_000);
  ctrl.sampleThroughput({ totalActiveBps: 4.1 * 1024 * 1024, activeWorkers: 3, queuedRemaining: 15 });
  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'saturated');

  // After 10m saturation cooldown expires, returns to steady
  clock.advance(6 * 60_000);
  ctrl.sampleThroughput({ totalActiveBps: 4.1 * 1024 * 1024, activeWorkers: 3, queuedRemaining: 15 });
  assert.equal(ctrl.getTelemetry().phase, 'steady');
});

test('AdaptiveConcurrencyController: small-file workloads pass probe via completions/min fallback', () => {
  const clock = createClock();
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 2,
      maxBurstWorkers: 5,
      configuredChunks: 1,
    },
    { now: clock.now },
  );

  // Simulate small NES/SNES ROMs (~1 MiB) completing steadily during 90s baseline (1 every 10s = 6/min)
  for (let elapsed = 0; elapsed <= 90_000; elapsed += 5_000) {
    if (elapsed > 0 && elapsed % 10_000 === 0) {
      ctrl.recordTransferComplete('mirror.rgt.test', 1 * 1024 * 1024, 900);
    }
    ctrl.sampleThroughput({
      totalActiveBps: 600 * 1024,
      activeWorkers: 2,
      queuedRemaining: 100,
    });
    if (elapsed < 90_000) clock.advance(5_000);
  }
  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'probing');

  // During 30s probe, aggregate bps looks flat (610 KB/s) but completions jump to 1 every 5s (12/min = +100%)
  clock.advance(5_000);
  for (let elapsed = 0; elapsed <= 30_000; elapsed += 5_000) {
    ctrl.recordTransferComplete('mirror.rgt.test', 1 * 1024 * 1024, 800);
    ctrl.sampleThroughput({
      totalActiveBps: 610 * 1024,
      activeWorkers: 3,
      queuedRemaining: 90,
    });
    if (elapsed < 30_000) clock.advance(5_000);
  }

  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'steady');
});

test('AdaptiveConcurrencyController: coalesces sibling 429/503 bursts and applies multiplicative decrease + exponential cooldown', () => {
  const clock = createClock();
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 2,
      maxBurstWorkers: 8,
      configuredChunks: 3,
    },
    { now: clock.now },
  );

  // Ramp up to 6 workers (2 -> 3 -> 4 -> 5 -> 6), stepping cleanly into each probe window
  let bps = 2 * 1024 * 1024;
  for (let step = 0; step < 4; step += 1) {
    while (ctrl.getTelemetry().phase !== 'probing') {
      ctrl.sampleThroughput({
        totalActiveBps: bps,
        activeWorkers: ctrl.getEffectiveWorkerLimit(),
        queuedRemaining: 100,
      });
      clock.advance(5_000);
    }
    bps = Math.round(bps * 1.3);
    feedSamples(ctrl, clock, 30_000, 5_000, () => ({
      totalActiveBps: bps,
      activeWorkers: ctrl.getEffectiveWorkerLimit(),
      queuedRemaining: 100,
    }));
    clock.advance(5_000);
  }
  assert.equal(ctrl.getEffectiveWorkerLimit(), 6);

  // 3 sibling workers hit HTTP 503 within 1 second -> coalesced into ONE decrease (6 -> 3) & 5m cooldown
  ctrl.recordMirrorThrottle('cdn1.rgt.test', 503);
  clock.advance(500);
  ctrl.recordMirrorThrottle('cdn1.rgt.test', 503);
  clock.advance(500);
  ctrl.recordMirrorThrottle('cdn1.rgt.test', 503);

  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getTelemetry().phase, 'cooldown');
  assert.ok(ctrl.isHostInCooldown('cdn1.rgt.test'));
  assert.ok(ctrl.getTelemetry().cooldownRemainingMs >= 4 * 60_000);
  assert.ok(ctrl.getTelemetry().cooldownRemainingMs <= 5 * 60_000);

  // Second distinct throttle after coalesce window -> multiplicative drop (3 -> 2 baseline) & 15m cooldown
  clock.advance(10_000);
  ctrl.recordMirrorThrottle('cdn2.rgt.test', 429, 120);
  assert.equal(ctrl.getEffectiveWorkerLimit(), 2);
  assert.ok(ctrl.getTelemetry().cooldownRemainingMs >= 14 * 60_000);
  assert.ok(ctrl.isHostInCooldown('cdn2.rgt.test'));
});

test('AdaptiveConcurrencyController: automatically tapers Range chunk count as bonus workers scale', () => {
  assert.equal(computeAdaptiveStreamBudget(3, 8, 3), 12);

  const clock = createClock();
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 3,
      maxBurstWorkers: 8,
      configuredChunks: 3,
    },
    { now: clock.now },
  );

  // At baseline 3 workers -> full 3x chunks
  assert.equal(ctrl.getEffectiveWorkerLimit(), 3);
  assert.equal(ctrl.getEffectiveChunkCount(), 3);

  // Probe to 4 workers -> budget 12 / 4 = 3x
  feedSamples(ctrl, clock, 90_000, 10_000, () => ({
    totalActiveBps: 3 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 80,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 4);
  assert.equal(ctrl.getEffectiveChunkCount(), 3);

  // Confirm 4, probe to 5 -> budget 12 / 5 = 2x
  clock.advance(5_000);
  feedSamples(ctrl, clock, 30_000, 5_000, () => ({
    totalActiveBps: 4.5 * 1024 * 1024,
    activeWorkers: 4,
    queuedRemaining: 75,
  }));
  clock.advance(5_000);
  feedSamples(ctrl, clock, 90_000, 10_000, () => ({
    totalActiveBps: 4.5 * 1024 * 1024,
    activeWorkers: 4,
    queuedRemaining: 70,
  }));
  assert.equal(ctrl.getEffectiveWorkerLimit(), 5);
  assert.equal(ctrl.getEffectiveChunkCount(), 2);

  // Confirm 5 -> 6 -> 7 -> at 7 workers budget 12 / 7 = 1x
  let speed = 6.0 * 1024 * 1024;
  for (let step = 0; step < 2; step += 1) {
    clock.advance(5_000);
    feedSamples(ctrl, clock, 30_000, 5_000, () => ({
      totalActiveBps: speed,
      activeWorkers: ctrl.getEffectiveWorkerLimit(),
      queuedRemaining: 60,
    }));
    clock.advance(5_000);
    while (ctrl.getTelemetry().phase !== 'probing') {
      ctrl.sampleThroughput({
        totalActiveBps: speed,
        activeWorkers: ctrl.getEffectiveWorkerLimit(),
        queuedRemaining: 55,
      });
      clock.advance(5_000);
    }
    speed = Math.round(speed * 1.3);
  }
  assert.equal(ctrl.getEffectiveWorkerLimit(), 7);
  assert.equal(ctrl.getEffectiveChunkCount(), 1);
});

test('AdaptiveConcurrencyController: 24h UTC headroom profile adjusts stability window for quiet vs busy hours', () => {
  // Hour 04 UTC is historically quiet (60s stability window); Hour 18 UTC is historically busy (150s)
  const quietClock = createClock(Date.UTC(2026, 11, 7, 4, 0, 0));
  const quietCtrl = new AdaptiveConcurrencyController(
    { enabled: true, baseWorkers: 2, maxBurstWorkers: 6, configuredChunks: 2 },
    { now: quietClock.now },
  );
  quietCtrl.loadHourlyProfile({
    '4': { successProbes: 5, throttleHits: 0, peakWorkers: 6 },
    '18': { successProbes: 1, throttleHits: 5, peakWorkers: 3 },
  });

  // After 60s in quiet hour 4 UTC, should already probe +1
  feedSamples(quietCtrl, quietClock, 60_000, 5_000, () => ({
    totalActiveBps: 2 * 1024 * 1024,
    activeWorkers: 2,
    queuedRemaining: 30,
  }));
  assert.equal(quietCtrl.getEffectiveWorkerLimit(), 3);

  // In busy hour 18 UTC, should NOT probe after 90s, but SHOULD probe at 150s
  const busyClock = createClock(Date.UTC(2026, 11, 7, 18, 0, 0));
  const busyCtrl = new AdaptiveConcurrencyController(
    { enabled: true, baseWorkers: 2, maxBurstWorkers: 6, configuredChunks: 2 },
    { now: busyClock.now },
  );
  busyCtrl.loadHourlyProfile(quietCtrl.exportHourlyProfile());

  feedSamples(busyCtrl, busyClock, 90_000, 5_000, () => ({
    totalActiveBps: 2 * 1024 * 1024,
    activeWorkers: 2,
    queuedRemaining: 30,
  }));
  assert.equal(busyCtrl.getEffectiveWorkerLimit(), 2);

  busyClock.advance(5_000);
  feedSamples(busyCtrl, busyClock, 60_000, 5_000, () => ({
    totalActiveBps: 2 * 1024 * 1024,
    activeWorkers: 2,
    queuedRemaining: 30,
  }));
  assert.equal(busyCtrl.getEffectiveWorkerLimit(), 3);
});

test('Config persistence (SQLite v36), runtime diff, and Config Backup round-trip adaptive burst fields', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-adaptive-burst-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevDownloadDir = process.env.DOWNLOAD_DIR;
  const prevBurstEnabled = process.env.SCRAPER_ADAPTIVE_BURST_ENABLED;
  const prevBurstMax = process.env.SCRAPER_ADAPTIVE_BURST_MAX;

  try {
    process.env.DATA_DIR = path.join(tempRoot, 'data');
    process.env.DOWNLOAD_DIR = path.join(tempRoot, 'downloads');
    delete process.env.SCRAPER_ADAPTIVE_BURST_ENABLED;
    delete process.env.SCRAPER_ADAPTIVE_BURST_MAX;

    const db = await import(`../src/server/db.ts?burstTest=${Date.now()}`);
    const initial = db.getPublicConfig();
    assert.equal(initial.adaptiveBurstEnabled, false);
    assert.equal(initial.adaptiveBurstMax, 6);

    const updated = db.updateConfig({
      maxConcurrency: 3,
      adaptiveBurstEnabled: true,
      adaptiveBurstMax: 8,
    });
    assert.equal(updated.adaptiveBurstEnabled, true);
    assert.equal(updated.adaptiveBurstMax, 8);

    // Hourly profile persistence in runtime_state
    db.saveAdaptiveBurstHourlyProfile({
      '3': { successProbes: 4, throttleHits: 0, peakWorkers: 7 },
    });
    const loadedProfile = db.getAdaptiveBurstHourlyProfile();
    assert.deepEqual(loadedProfile['3'], { successProbes: 4, throttleHits: 0, peakWorkers: 7 });

    // Download thread history persistence in runtime_state
    const sampleHistory = [
      {
        timestamp: '2026-12-08T01:00:00.000Z',
        activeWorkers: 3,
        targetWorkers: 3,
        baseWorkers: 2,
        bonusWorkers: 1,
        maxBurstWorkers: 6,
        effectiveChunks: 2,
        bytesPerSec: 4_500_000,
        phase: 'steady',
        event: 'confirmed',
      },
    ];
    db.saveAdaptiveBurstHistory(sampleHistory);
    const loadedHistory = db.getAdaptiveBurstHistory();
    assert.equal(loadedHistory.length, 1);

    // Runtime sync diff marks concurrencyChanged on adaptiveBurst changes
    const diff = diffRuntimeSyncSettings(initial, updated);
    assert.equal(diff.changed, true);
    assert.equal(diff.concurrencyChanged, true);
    assert.match(diff.changeSummary, /Bonus Threads/i);

    // Config Backup export & restore plan preserves adaptiveBurstEnabled & adaptiveBurstMax
    const doc = buildConfigBackupSnapshot(updated, '1.65.0');
    assert.equal(doc.settings.pacing.adaptiveBurstEnabled, true);
    assert.equal(doc.settings.pacing.adaptiveBurstMax, 8);

    const plan = parseAndValidateConfigBackup(doc, initial);
    assert.equal(plan.valid, true);
    assert.equal(plan.patch?.adaptiveBurstEnabled, true);
    assert.equal(plan.patch?.adaptiveBurstMax, 8);
  } finally {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDownloadDir === undefined) delete process.env.DOWNLOAD_DIR;
    else process.env.DOWNLOAD_DIR = prevDownloadDir;
    if (prevBurstEnabled === undefined) delete process.env.SCRAPER_ADAPTIVE_BURST_ENABLED;
    else process.env.SCRAPER_ADAPTIVE_BURST_ENABLED = prevBurstEnabled;
    if (prevBurstMax === undefined) delete process.env.SCRAPER_ADAPTIVE_BURST_MAX;
    else process.env.SCRAPER_ADAPTIVE_BURST_MAX = prevBurstMax;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('AdaptiveConcurrencyController: records persisted thread history across probes, confirmations, throttles, and fixed-mode runs', () => {
  const clock = createClock(Date.UTC(2026, 11, 8, 5, 0, 0));
  const persistedSnapshots: number[] = [];
  const ctrl = new AdaptiveConcurrencyController(
    {
      enabled: true,
      baseWorkers: 2,
      maxBurstWorkers: 6,
      configuredChunks: 3,
    },
    {
      now: clock.now,
      historySampleIntervalMs: 20_000,
      historyPersistIntervalMs: 30_000,
      onHistoryChange: (hist) => persistedSnapshots.push(hist.length),
    },
  );

  // Ramp to +1 probe (90s)
  feedSamples(ctrl, clock, 90_000, 5_000, () => ({
    totalActiveBps: 2.0 * 1024 * 1024,
    activeWorkers: ctrl.getEffectiveWorkerLimit(),
    queuedRemaining: 25,
  }));

  // Confirm +1 bonus slot (30s)
  clock.advance(5_000);
  feedSamples(ctrl, clock, 30_000, 5_000, () => ({
    totalActiveBps: 3.0 * 1024 * 1024,
    activeWorkers: 3,
    queuedRemaining: 20,
  }));

  // Trigger mirror throttle backoff
  clock.advance(5_000);
  ctrl.recordMirrorThrottle('mirror.rgt.test', 503, 120);

  const tel = ctrl.getTelemetry();
  assert.ok(tel.history.length >= 4, 'expected periodic and event-driven history samples');
  assert.ok(
    tel.history.some((s) => s.event === 'probe' && s.targetWorkers === 3),
    'expected probe event sample at 3 target workers',
  );
  assert.ok(
    tel.history.some((s) => s.event === 'confirmed' && s.bonusWorkers === 1),
    'expected confirmed bonus slot sample',
  );
  assert.ok(
    tel.history.some((s) => s.event === 'throttle' && s.phase === 'cooldown'),
    'expected throttle backoff event sample',
  );
  assert.equal(tel.hourlyProfile['5']?.successProbes, 1);
  assert.equal(tel.hourlyProfile['5']?.throttleHits, 1);
  assert.equal(tel.hourlyProfile['5']?.peakWorkers, 3);
  assert.ok(persistedSnapshots.length >= 3, 'expected history persistence callbacks on state events');

  // Rehydrating into a fresh controller restores full history cleanly
  const restored = new AdaptiveConcurrencyController(
    { enabled: false, baseWorkers: 2, maxBurstWorkers: 6, configuredChunks: 3 },
    { now: clock.now },
  );
  restored.loadHistory(ctrl.exportHistory());
  assert.equal(restored.getTelemetry().history.length, tel.history.length);

  // Fixed (disabled) mode still records active thread samples without bonus workers
  clock.advance(25_000);
  restored.sampleThroughput({ totalActiveBps: 1.8 * 1024 * 1024, activeWorkers: 2, queuedRemaining: 5 });
  const afterFixed = restored.getTelemetry().history;
  assert.equal(afterFixed.length, tel.history.length + 1);
  assert.equal(afterFixed[afterFixed.length - 1]?.phase, 'disabled');
  assert.equal(afterFixed[afterFixed.length - 1]?.bonusWorkers, 0);
  assert.equal(afterFixed[afterFixed.length - 1]?.activeWorkers, 2);
});

