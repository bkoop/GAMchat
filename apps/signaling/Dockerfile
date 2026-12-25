FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/protocol/package.json ./packages/protocol/
COPY apps/signaling/package.json ./apps/signaling/

RUN npm install --workspace=@gamchat/protocol --workspace=@gamchat/signaling

COPY packages/protocol ./packages/protocol
COPY apps/signaling ./apps/signaling

RUN npm run build --workspace=@gamchat/protocol && npm run build --workspace=@gamchat/signaling

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/protocol/package.json ./packages/protocol/
COPY --from=builder /app/packages/protocol/dist ./packages/protocol/dist
COPY --from=builder /app/apps/signaling/package.json ./apps/signaling/
COPY --from=builder /app/apps/signaling/dist ./apps/signaling/dist

USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://localhost:${PORT}/health || exit 1

CMD ["node", "apps/signaling/dist/index.js"]
