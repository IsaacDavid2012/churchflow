# Secret Rotation Guide — ServeSync / ChurchFlow

> **CRITICAL:** The previous fallback secrets (`servesync_jwt_super_secret_key_2026`, `servesync_jwt_refresh_secret_key_2026`, `jarvis_internal_token_v2_994821a8c`, and `servesync_secret`) were committed to Git history and **must be treated as compromised**.

## 1. Generate Fresh Cryptographic Secrets
Run the following on your production host:

```bash
echo "JWT_SECRET=$(openssl rand -hex 48)"
echo "JWT_REFRESH_SECRET=$(openssl rand -hex 48)"
echo "WA_INTERNAL_TOKEN=$(openssl rand -hex 48)"
echo "DB_PASSWORD=$(openssl rand -hex 32)"
```

## 2. Update Production Environment Variables
1. Update **Backend / Docker Compose** `.env` (and Coolify environment variables if using Coolify):
   - `JWT_SECRET=<new 96-char hex>`
   - `JWT_REFRESH_SECRET=<new 96-char hex>`
   - `WA_INTERNAL_TOKEN=<new 96-char hex>`
   - `DB_PASSWORD=<new 64-char hex>`
2. Update **WhatsApp Gateway** (`whatsapp-gateway/.env`) with the **exact same** `WA_INTERNAL_TOKEN`.
3. Update PostgreSQL user password inside the running DB container before restarting the app:
   ```bash
   docker exec -it <postgres_container> psql -U servesync -c "ALTER USER servesync WITH PASSWORD '<new_db_password>';"
   ```

## 3. Restart Services & Verify
1. Restart backend + gateway:
   ```bash
   docker compose up -d --build
   ```
2. Confirm all existing users are forced to re-authenticate (new `JWT_SECRET` invalidates all old JWTs).
3. Check logs for `[FATAL]` startup errors — none should appear.
