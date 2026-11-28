export const standardPolicy = {
  idleMs: 120_000, warningMs: 10_000, backgroundMs: 30_000,
  absoluteMs: 900_000, reviewMs: 45_000, stepUpMs: 60_000,
};

export const demoPolicy = {
  ...standardPolicy, idleMs: 20_000, backgroundMs: 8_000, absoluteMs: 90_000, reviewMs: 15_000,
};

export function beginTrust(now) {
  return { unlockedAt: now, lastActivityAt: now, backgroundedAt: null, observedAt: now };
}

export function evaluate(trust, now, policy) {
  if (!trust || now < trust.observedAt) return { state: 'LOCKED', remainingMs: 0 };
  const idleRemaining = policy.idleMs - (now - trust.lastActivityAt);
  const remainingMs = Math.min(idleRemaining, policy.absoluteMs - (now - trust.unlockedAt));
  const backgroundExpired = trust.backgroundedAt !== null
    && now - trust.backgroundedAt >= policy.backgroundMs;
  if (remainingMs <= 0 || backgroundExpired) return { state: 'LOCKED', remainingMs: 0 };
  return { state: remainingMs <= policy.warningMs ? 'WARNING' : 'UNLOCKED', remainingMs };
}

export function isFresh(since, now, limitMs) {
  return Number.isFinite(since) && now >= since && now - since < limitMs;
}
