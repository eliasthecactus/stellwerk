# syntax=docker/dockerfile:1
# The base image is pinned by digest (the multi-platform index). Dependabot updates the digest in both stages.
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY server server
COPY web web
# The documentation is built into the web app.
COPY docs docs
# npm puts most packages into node_modules of the project and some into the one of the server. The folder is made so that
# the image can take both, whether there are any there or not.
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p server/node_modules

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ARG APP_VERSION=0.0.0-dev
ENV NODE_ENV=production \
    APP_VERSION=$APP_VERSION \
    DATA_DIR=/data \
    WEB_DIR=/app/web/dist \
    PORT=8080
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/templates.json server/
COPY --from=build /app/web/dist web/dist
# The application is started with node alone. The package managers of the base image bring libraries of their own, with
# known vulnerabilities that only a new base image fixes.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
    && mkdir -p /data /backup && chown node:node /data /backup
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('https').get({host:'127.0.0.1',port:process.env.PORT||8080,path:'/healthz',rejectUnauthorized:false,timeout:4000},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
LABEL org.opencontainers.image.title="Stellwerk" \
      org.opencontainers.image.description="Self-hosted information security management system (ISMS)" \
      org.opencontainers.image.licenses="MIT"
CMD ["node", "server/dist/index.js"]
