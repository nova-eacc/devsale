# Build from the repository root:  docker build -f server/Dockerfile -t devsale-server .
FROM node:22-slim AS build
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/package.json
RUN pnpm install --frozen-lockfile --filter @devsale/server...
COPY server server
RUN pnpm --filter @devsale/server build \
 && pnpm --filter @devsale/server deploy --legacy --prod /out \
 && cp -r server/dist /out/dist

FROM node:22-slim
ENV NODE_ENV=production \
    PORT=4800 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=build /out /app
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 4800
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.js"]
