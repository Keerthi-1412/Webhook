FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm install

COPY . .
RUN npm run build --workspace apps/web
RUN mkdir -p apps/api/public && cp -r apps/web/dist/. apps/api/public/

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Safe-by-default for hosted/production use; docker-compose.yml overrides this to false for local dev.
ENV SSRF_PROTECT=true
COPY --from=build /app ./

EXPOSE 8787
CMD ["npx", "tsx", "apps/api/src/index.ts"]
