/**
 * Small in-memory sliding-window rate limiter (no extra dependency). Limits
 * reset when the server restarts and are per server instance. Check with
 * wait(), then record() the hit only if it's allowed.
 */
export class RateLimiter {
  /** @param {{ now?: () => number }} [options] Clock override for tests. */
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.hits = new Map();
  }

  // Read-only: the same key can be checked with several windows
  // (e.g. a 30-second cooldown and an hourly cap), so only sweep() prunes.
  recent(key, windowMs) {
    const since = this.now() - windowMs;
    return (this.hits.get(key) || []).filter((time) => time > since);
  }

  /**
   * @param {string} key
   * @param {number} limit Hits allowed per window.
   * @param {number} windowMs
   * @returns {number} Seconds to wait before another hit is allowed (0 = allowed now).
   */
  wait(key, limit, windowMs) {
    const list = this.recent(key, windowMs);
    if (list.length < limit) return 0;
    return Math.max(1, Math.ceil((list[list.length - limit] + windowMs - this.now()) / 1000));
  }

  record(key) {
    const list = this.hits.get(key) || [];
    list.push(this.now());
    this.hits.set(key, list);
  }

  count(key, windowMs) {
    return this.recent(key, windowMs).length;
  }

  reset(key) {
    this.hits.delete(key);
  }

  // Drop entries older than the longest window so memory doesn't grow.
  sweep(maxWindowMs) {
    for (const key of [...this.hits.keys()]) {
      const list = this.recent(key, maxWindowMs);
      if (list.length) this.hits.set(key, list);
      else this.hits.delete(key);
    }
  }
}
