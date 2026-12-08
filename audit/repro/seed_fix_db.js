const path = require('path');
const { Pool } = require(path.resolve(__dirname, '../../backend/node_modules/pg'));
const bcrypt = require(path.resolve(__dirname, '../../backend/node_modules/bcryptjs'));
const { v4: uuidv4 } = require(path.resolve(__dirname, '../../backend/node_modules/uuid'));

const pool = new Pool({
  host: '127.0.0.1',
  port: 5440,
  user: 'servesync',
  password: 'fix_audit_db_password_123',
  database: 'servesync_fix',
});

async function main() {
  const pwHash = await bcrypt.hash('AuditPass123!', 10);

  // 1. Seed 5 role users
  const roles = ['admin', 'pastor', 'manager', 'leader', 'member'];
  const users = {};
  for (const r of roles) {
    const res = await pool.query(
      `INSERT INTO users (username, email, password_hash, name, role, status)
       VALUES ($1, $2, $3, $4, $5, 'active')
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, status = 'active'
       RETURNING id, username, role`,
      [`audit_${r}`, `audit_${r}@test.local`, pwHash, `Audit ${r.toUpperCase()}`, r]
    );
    users[r] = res.rows[0];
  }

  // Also seed an 'isaac' admin for whatsapp hub tests if needed
  await pool.query(
    `INSERT INTO users (username, email, password_hash, name, role, status)
     VALUES ('isaac', 'isaac@test.local', $1, 'Isaac', 'admin', 'active')
     ON CONFLICT (username) DO NOTHING`,
    [pwHash]
  );

  // 2. Seed church_profile & campus
  const cpCount = await pool.query('SELECT COUNT(*) FROM church_profile');
  if (parseInt(cpCount.rows[0].count, 10) === 0) {
    await pool.query(`INSERT INTO church_profile (name, tagline) VALUES ('Audit Church', 'Test Tagline')`);
  }
  const campusRes = await pool.query(
    `INSERT INTO campuses (name) VALUES ('Main Campus') ON CONFLICT DO NOTHING RETURNING id`
  );
  const campusId = campusRes.rows[0]?.id || (await pool.query('SELECT id FROM campuses LIMIT 1')).rows[0].id;

  // 3. Seed 10 positions
  const posNames = [
    'Worship Leader', 'Drums', 'Bass', 'Keys', 'Acoustic Guitar',
    'Electric Guitar', 'Vocals', 'Sound', 'ProPresenter', 'Live Camera',
  ];
  const positionIds = [];
  for (let i = 0; i < posNames.length; i++) {
    const pRes = await pool.query(
      `INSERT INTO positions_template (name, ministry, sort_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE SET sort_order = EXCLUDED.sort_order
       RETURNING id`,
      [posNames[i], i < 7 ? 'Worship Team' : 'Media Team', i + 1]
    );
    positionIds.push(pRes.rows[0].id);
  }

  // 4. Seed 200 musicians
  const musCount = parseInt((await pool.query('SELECT COUNT(*) FROM musicians')).rows[0].count, 10);
  const musicianIds = [];
  if (musCount < 200) {
    for (let i = musCount; i < 200; i++) {
      const role1 = posNames[i % posNames.length];
      const role2 = posNames[(i + 3) % posNames.length];
      const phone = `+6012${String(1000000 + i).slice(-7)}`;
      const mRes = await pool.query(
        `INSERT INTO musicians (name, email, phone, roles, ministry, active, status)
         VALUES ($1, $2, $3, $4, 'Worship Team', true, 'member')
         RETURNING id`,
        [`Member ${i + 1}`, `member${i + 1}@test.local`, phone, [role1, role2]]
      );
      musicianIds.push(mRes.rows[0].id);
    }
  } else {
    const allM = await pool.query('SELECT id FROM musicians LIMIT 200');
    allM.rows.forEach((r) => musicianIds.push(r.id));
  }

  // 5. Seed 500 services
  const svcCount = parseInt((await pool.query('SELECT COUNT(*) FROM services')).rows[0].count, 10);
  if (svcCount < 500) {
    const baseDate = new Date('2025-01-05T00:00:00Z');
    for (let i = svcCount; i < 500; i++) {
      const d = new Date(baseDate.getTime() + i * 2 * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const tok = uuidv4().replace(/-/g, '').slice(0, 12);
      const sRes = await pool.query(
        `INSERT INTO services (service_date, service_time, service_type, campus_id, theme, token, status, worship_leader_id)
         VALUES ($1, '10:00 AM', 'Sunday Celebration', $2, $3, $4, 'rostered', $5)
         RETURNING id`,
        [dateStr, campusId, `Theme ${i + 1}`, tok, musicianIds[i % musicianIds.length]]
      );
      if (i < 100) {
        await pool.query(
          `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status)
           VALUES ($1, $2, $3, 'primary', 'confirmed')
           ON CONFLICT DO NOTHING`,
          [sRes.rows[0].id, positionIds[1], musicianIds[(i + 1) % musicianIds.length]]
        );
      }
    }
  }

  // 6. Seed 50 songs
  const songCount = parseInt((await pool.query('SELECT COUNT(*) FROM songs')).rows[0].count, 10);
  if (songCount < 50) {
    for (let i = songCount; i < 50; i++) {
      await pool.query(
        `INSERT INTO songs (title, artist, default_key, bpm, lyrics_preview)
         VALUES ($1, $2, 'G', 120, 'Praise the Lord')`,
        [`Audit Song ${i + 1}`, `Artist ${i + 1}`]
      );
    }
  }

  console.log(JSON.stringify({ seeded: true, users, counts: { musicians: 200, services: 500, songs: 50, positions: 10 } }, null, 2));
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
