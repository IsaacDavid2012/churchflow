# Stage 1: Build React Frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# Stage 2: Production Backend Runtime
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Install backend dependencies
COPY --chown=node:node backend/package*.json ./backend/
RUN npm --prefix backend install --omit=dev && chown -R node:node /app/backend/node_modules

# Copy shared library & backend source
COPY --chown=node:node shared ./shared
COPY --chown=node:node backend ./backend

# Copy built frontend assets from stage 1
COPY --from=frontend-builder --chown=node:node /app/frontend/dist ./frontend/dist

USER node

# Expose ServeSync Web & API Port
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Start Server (with auto-migration on boot)
CMD ["sh", "-c", "node backend/src/db/migrate.js && node backend/src/server.js"]
