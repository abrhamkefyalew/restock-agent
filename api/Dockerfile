# ---- build ----
FROM node:22-alpine AS build
# better-sqlite3 is a native module. If no prebuilt binary matches this platform
# it compiles from source, which needs a toolchain in the build stage only.
RUN apk add --no-cache python3 make g++
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S app && adduser -S app -G app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./

# Identity and audit live in this file, on a Docker volume. The directory must
# exist in the image and belong to the runtime user, otherwise the mount point
# is created as root and SQLite cannot write to it.
RUN mkdir -p /app/data && chown -R app:app /app/data
VOLUME ["/app/data"]

USER app
EXPOSE 4000
CMD ["node", "dist/main.js"]
