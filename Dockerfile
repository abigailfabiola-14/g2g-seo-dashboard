FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 STORAGE_DIR=/app/storage
COPY package.json server.js setup.js ./
COPY public ./public
COPY sync ./sync
RUN mkdir -p /app/storage && chown -R node:node /app/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]
