FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_MODE=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/app/data/scheduling.sqlite
COPY --chown=node:node package.json server.mjs index.html app.js styles.css service-worker.js manifest.webmanifest icon.svg icon-192.png icon-512.png ./
COPY --chown=node:node src/ ./src/
RUN install -d -o node -g node -m 0700 /app/data
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
