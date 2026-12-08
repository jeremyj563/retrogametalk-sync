import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLocalHourlyBurstProfile,
  describeSyncRunForTelemetry,
  migrateTelemetryDeckPrefs,
  summarizeThreadHistory,
} from '../src/shared/telemetryDeck.ts';
import type { AdaptiveBurstHistorySample, SyncRunRecord } from '../src/types.ts';

test('migrateTelemetryDeckPrefs maps legacy percentiles slide into pacing percentiles sub-view', () => {
  const migrated = migrateTelemetryDeckPrefs({
    activeSlide: 'percentiles',
    autoCycle: true,
  });
  assert.equal(migrated.activeSlide, 'pacing');
  assert.equal(migrated.pacingView, 'percentiles');
  assert.equal(migrated.autoCycle, true);
  assert.equal(migrated.threadsView, 'timeline');

  const threadsPref = migrateTelemetryDeckPrefs({
    activeSlide: 'threads',
    autoCycle: false,
    threadsView: 'hourly',
  });
  assert.equal(threadsPref.activeSlide, 'threads');
  assert.equal(threadsPref.threadsView, 'hourly');
});

test('buildLocalHourlyBurstProfile maps UTC buckets into local 24-hour clock accurately', () => {
  // PST (UTC-8) -> getTimezoneOffset() === +480
  const slots = buildLocalHourlyBurstProfile(
    {
      '8': { successProbes: 4, throttleHits: 0, peakWorkers: 6 }, // 00:00 PST
      '20': { successProbes: 1, throttleHits: 4, peakWorkers: 3 }, // 12:00 PST
      '22': { successProbes: 0, throttleHits: 3, peakWorkers: 2 }, // 14:00 PST
    },
    2,
    480,
  );
  assert.equal(slots.length, 24);
  assert.equal(slots[0].utcHour, 8);
  assert.equal(slots[0].peakWorkers, 6);
  assert.equal(slots[0].bonusPeak, 4);
  assert.equal(slots[0].health, 'bonus');
  assert.equal(slots[0].pacingWindowSec, 60);

  assert.equal(slots[12].utcHour, 20);
  assert.equal(slots[12].health, 'mixed');
  assert.equal(slots[12].pacingWindowSec, 150);

  assert.equal(slots[14].utcHour, 22);
  assert.equal(slots[14].health, 'throttled');
  assert.equal(slots[14].pacingWindowSec, 150);

  assert.equal(slots[5].hasData, false);
  assert.equal(slots[5].health, 'empty');
});

test('summarizeThreadHistory computes peak bonus workers, boosted percentage, and event counts', () => {
  const samples: AdaptiveBurstHistorySample[] = [
    {
      timestamp: '2026-12-08T00:00:00.000Z',
      activeWorkers: 2,
      targetWorkers: 2,
      baseWorkers: 2,
      bonusWorkers: 0,
      maxBurstWorkers: 6,
      effectiveChunks: 3,
      bytesPerSec: 2_000_000,
      phase: 'steady',
      event: null,
    },
    {
      timestamp: '2026-12-08T00:01:30.000Z',
      activeWorkers: 3,
      targetWorkers: 3,
      baseWorkers: 2,
      bonusWorkers: 1,
      maxBurstWorkers: 6,
      effectiveChunks: 3,
      bytesPerSec: 3_100_000,
      phase: 'probing',
      event: 'probe',
    },
    {
      timestamp: '2026-12-08T00:02:00.000Z',
      activeWorkers: 3,
      targetWorkers: 3,
      baseWorkers: 2,
      bonusWorkers: 1,
      maxBurstWorkers: 6,
      effectiveChunks: 3,
      bytesPerSec: 3_200_000,
      phase: 'steady',
      event: 'confirmed',
    },
    {
      timestamp: '2026-12-08T00:04:00.000Z',
      activeWorkers: 4,
      targetWorkers: 2,
      baseWorkers: 2,
      bonusWorkers: 0,
      maxBurstWorkers: 6,
      effectiveChunks: 3,
      bytesPerSec: 1_500_000,
      phase: 'cooldown',
      event: 'throttle',
    },
  ];

  const summary = summarizeThreadHistory(samples, undefined);
  assert.equal(summary.sampleCount, 4);
  assert.equal(summary.peakActiveWorkers, 4);
  assert.equal(summary.peakTargetWorkers, 3);
  assert.equal(summary.peakBonusWorkers, 1);
  assert.equal(summary.boostedSamples, 3); // samples 1, 2, and 3 (activeWorkers=4 > base=2)
  assert.equal(summary.boostedPct, 75);
  assert.equal(summary.confirmedProbes, 1);
  assert.equal(summary.throttles, 1);
});

test('describeSyncRunForTelemetry labels queue runs accurately and uses index-first dry-run summaries', () => {
  const queueRun: SyncRunRecord = {
    id: 42,
    triggerType: 'download',
    mode: 'incremental',
    dryRun: false,
    status: 'completed',
    startedAt: '2026-12-08T00:00:00.000Z',
    finishedAt: '2026-12-08T00:10:00.000Z',
    pagesCrawled: 0,
    newFound: 0,
    downloadedCount: 15,
    skippedCount: 0,
    failedCount: 1,
    bytesDownloaded: 1_200_000_000,
    rateLimitHits: 0,
    avgDelayMs: 250,
    errorSummary: null,
  };
  assert.equal(describeSyncRunForTelemetry(queueRun).scopeLabel, 'queue');

  const dryRun: SyncRunRecord = {
    ...queueRun,
    id: 43,
    triggerType: 'manual',
    mode: 'incremental',
    dryRun: true,
    downloadedCount: 0,
    bytesDownloaded: 0,
    summary: {
      strategy: 'index_first',
      ruleScopeLabel: 'SNES + GBA',
      totalRuleMatched: 120,
      wouldDownloadCount: 18,
      alreadyOnDiskCount: 102,
      excludedByRulesCount: 400,
      estimatedDownloadBytes: 640_000_000,
      refreshedConsoles: ['SNES'],
      newDeltaDiscoveredCount: 2,
      consoleBreakdown: [],
      sampleReleases: [],
    },
  };
  const pres = describeSyncRunForTelemetry(dryRun);
  assert.equal(pres.isDry, true);
  assert.equal(pres.wouldDownloadCount, 18);
  assert.equal(pres.alreadyOnDiskCount, 102);
  assert.equal(pres.estimatedBytes, 640_000_000);
});
