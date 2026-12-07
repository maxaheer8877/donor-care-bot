# Donor Care Bot — zero dependencies, so the image is just Node + source.
# Tickets default to SQLite (data/tickets.db via node:sqlite). Set STORE=json to use tickets.json instead.
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY config ./config
# QA set used by the Aeon KB approve check (/admin/kb)
COPY test/qa-set.js ./test/qa-set.js
ENV NODE_ENV=production PORT=8787 DATA_DIR=/app/data STORE=sqlite CHAT_LOG_RETENTION_DAYS=90
RUN mkdir -p /app/data && chown -R node:node /app/data /app/config
USER node
# Railway: no VOLUME line (not supported); attach a Railway Volume at /app/data instead
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8787/health || exit 1
# --no-warnings hides node:sqlite's ExperimentalWarning on Node 22
CMD ["node", "--no-warnings", "src/server.js"]
