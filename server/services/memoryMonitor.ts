export interface MemorySnapshotMb {
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
  externalMB: number;
  arrayBuffersMB: number;
}

// Render Free instances have a hard 512 MB RAM ceiling.
export const SOFT_MEMORY_LIMIT_MB = 390;
export const CRITICAL_MEMORY_LIMIT_MB = 445;

let verificationQueueTail: Promise<void> = Promise.resolve();
let queuedVerificationCount = 0;

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

export function getMemorySnapshotMb(): MemorySnapshotMb {
  const m = process.memoryUsage();
  return {
    rssMB: toMb(m.rss),
    heapUsedMB: toMb(m.heapUsed),
    heapTotalMB: toMb(m.heapTotal),
    externalMB: toMb(m.external),
    arrayBuffersMB: toMb(m.arrayBuffers || 0),
  };
}

export function tryReclaimMemory(): void {
  const maybeGc = (globalThis as { gc?: () => void }).gc;
  if (typeof maybeGc === 'function') {
    try {
      maybeGc();
    } catch {
      // Ignore GC hook failure
    }
  }
}

export function logMemoryUsage(context: string, forceWarn = false): MemorySnapshotMb {
  const snap = getMemorySnapshotMb();
  const summary = `[TrustLens AI][Memory] ${context} | rss=${snap.rssMB}MB heap=${snap.heapUsedMB}/${snap.heapTotalMB}MB ext=${snap.externalMB}MB ab=${snap.arrayBuffersMB}MB`;
  if (forceWarn || snap.rssMB >= SOFT_MEMORY_LIMIT_MB) {
    console.warn(summary);
  } else {
    console.info(summary);
  }
  return snap;
}

export function checkMemoryHeadroom(limitMb = CRITICAL_MEMORY_LIMIT_MB): {
  ok: boolean;
  snapshot: MemorySnapshotMb;
  limitMb: number;
} {
  let snap = getMemorySnapshotMb();
  if (snap.rssMB >= SOFT_MEMORY_LIMIT_MB) {
    tryReclaimMemory();
    snap = getMemorySnapshotMb();
  }
  return {
    ok: snap.rssMB < limitMb,
    snapshot: snap,
    limitMb,
  };
}

export function getVerificationQueueDepth(): number {
  return queuedVerificationCount;
}

/**
 * Centralized global verification queue (concurrency = 1).
 * Serializes image decoding, Detectra v3 ONNX inference, and Vision fallback
 * across all routes (pre-verify, submit, additional evidence, admin reverify,
 * and startup recovery) so peak RAM stays predictable on 512 MB instances.
 */
export function enqueueGlobalVerification<T>(label: string, task: () => Promise<T>): Promise<T> {
  queuedVerificationCount += 1;
  if (queuedVerificationCount > 1) {
    console.info(
      `[TrustLens AI][Queue] Queued "${label}" (pending=${queuedVerificationCount}).`
    );
  }

  const run = verificationQueueTail.then(async () => {
    try {
      return await task();
    } finally {
      queuedVerificationCount = Math.max(0, queuedVerificationCount - 1);
    }
  });

  verificationQueueTail = run.then(
    () => undefined,
    () => undefined
  );

  return run;
}
