# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter "@rumo/api..." --filter "@rumo/web..."
RUN pnpm --filter @rumo/web run build
RUN pnpm --filter @rumo/api run build

FROM node:24-bookworm-slim
ARG GIT_SHA
LABEL org.opencontainers.image.source="https://github.com/mloureiro/rumo" \
      org.opencontainers.image.title="rumo-api" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    PORT=4000 \
    WEB_ROOT=/app/web \
    GIT_SHA=${GIT_SHA}
COPY --from=build /repo/apps/api/dist /app/api
COPY --from=build /repo/apps/web/dist /app/web
USER 1000:1000
WORKDIR /app
EXPOSE 4000
ENTRYPOINT ["node", "/app/api/main.js"]
CMD ["serve"]
