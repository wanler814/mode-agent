# MoldAgent Studio V6.0 — Enterprise Single-Container Production Dockerfile
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm install

COPY shared ./shared
COPY backend ./backend
COPY frontend ./frontend
COPY knowledge_base ./knowledge_base
COPY freecad-addon ./freecad-addon
COPY scripts ./scripts

RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/backend/package.json ./backend/
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/frontend/dist ./frontend/dist
COPY --from=builder /app/knowledge_base ./knowledge_base
COPY --from=builder /app/freecad-addon ./freecad-addon
COPY --from=builder /app/scripts ./scripts

EXPOSE 3001
CMD ["node", "backend/dist/server.js"]
