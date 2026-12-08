const BASE = 'http://127.0.0.1:3099/api';

async function bench(name, url, token, concurrency, durationMs = 3000) {
  const latencies = [];
  let ok = 0;
  let errors = 0;
  const end = Date.now() + durationMs;

  async function worker() {
    while (Date.now() < end) {
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE}${url}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        await res.arrayBuffer();
        const dt = performance.now() - t0;
        latencies.push(dt);
        if (res.status >= 200 && res.status < 400) ok++;
        else errors++;
      } catch {
        errors++;
      }
    }
  }

  const tStart = performance.now();
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (performance.now() - tStart) / 1000;

  latencies.sort((a, b) => a - b);
  const pct = (p) => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))].toFixed(1) : '0');
  const rps = ((ok + errors) / elapsedSec).toFixed(1);
  console.log(`${name.padEnd(28)} | c=${String(concurrency).padEnd(3)} | rps=${rps.padStart(6)} | ok=${ok} err=${errors} | p50=${pct(0.5)}ms p95=${pct(0.95)}ms p99=${pct(0.99)}ms`);
}

async function main() {
  const loginRes = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'audit_admin', password: 'AuditPass123!' }),
  });
  const { token } = await loginRes.json();

  console.log('=== PHASE 7: LOAD TEST (10 / 50 / 200 CONCURRENT) ===');
  for (const c of [10, 50, 200]) {
    await bench('GET /services (500 rows)', '/services', token, c, 2500);
    await bench('GET /musicians (200 rows)', '/musicians', token, c, 2500);
    await bench('GET /feed', '/feed', token, c, 2500);
    await bench('GET /approvals', '/approvals', token, c, 2500);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
