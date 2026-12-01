# CodeMix DeepDefender web (context: repository root)
FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/extension/package.json apps/extension/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/design-tokens/package.json packages/design-tokens/package.json
RUN npm ci --workspace apps/web --include-workspace-root

FROM node:22-alpine AS build
WORKDIR /repo
# Server-side origin of the API, baked into the /api/v1 rewrite at build time.
ARG CDD_API_ORIGIN=http://api:8080
ENV CDD_API_ORIGIN=$CDD_API_ORIGIN
COPY --from=deps /repo/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY apps/web ./apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace apps/web

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S cdd && adduser -S cdd -G cdd
COPY --from=build --chown=cdd:cdd /repo/apps/web/.next/standalone ./
COPY --from=build --chown=cdd:cdd /repo/apps/web/.next/static ./apps/web/.next/static
USER cdd
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
