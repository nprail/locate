# The push relay only. Build from the repo root:  docker build -f relay/Dockerfile -t circlepin-relay .
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY relay/package.json relay/
RUN npm ci -w relay
COPY relay relay
RUN npm run build -w relay

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY relay/package.json ./
COPY --from=build /app/relay/dist dist
USER node
EXPOSE 8081
HEALTHCHECK CMD wget -qO- http://localhost:8081/healthz || exit 1
CMD ["node", "dist/index.js"]
