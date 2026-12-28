FROM --platform=$BUILDPLATFORM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches/ patches/
COPY packages/protocol/package.json packages/protocol/package.json
COPY apps/server/package.json apps/server/package.json
RUN pnpm --filter @ds-harness-remote/server... install --frozen-lockfile --ignore-scripts

COPY packages/protocol/src packages/protocol/src
COPY packages/protocol/tsconfig.json packages/protocol/tsconfig.json
COPY apps/server/src apps/server/src
COPY apps/server/web apps/server/web
COPY apps/server/tsconfig.json apps/server/tsconfig.json
RUN pnpm --filter @ds-harness-remote/protocol build \
    && pnpm --filter @ds-harness-remote/server build \
    && pnpm --filter @ds-harness-remote/server deploy --prod /out

# Install the compiled workspace package explicitly: runtime must not depend on
# a deploy/store snapshot taken before protocol was built. Normalize published
# files too: COPY/cp preserve source modes, including root-readable mode 000
# files that would otherwise become unreadable after switching to USER node.
RUN rm -rf /out/node_modules/@ds-harness-remote/protocol \
    && mkdir -p /out/node_modules/@ds-harness-remote/protocol \
    && cp packages/protocol/package.json /out/node_modules/@ds-harness-remote/protocol/ \
    && cp -R packages/protocol/dist /out/node_modules/@ds-harness-remote/protocol/dist \
    && chmod -R a+rX /out

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS runtime
RUN apk --no-cache upgrade && rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn* /usr/local/bin/corepack
ENV NODE_ENV=production \
    DSH_SERVER_HOST=0.0.0.0 \
    DSH_SERVER_PORT=8080 \
    DSH_SERVER_DATA_FILE=/data/state.json
WORKDIR /app
COPY --from=build /out/ ./
RUN mkdir /data /relay-control && chown node:node /data /relay-control && chmod 700 /relay-control
USER node
# Resolve the actual server import graph in the final image, including protocol.
RUN node --input-type=module -e "await import('./dist/server.js')"
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.DSH_SERVER_PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
