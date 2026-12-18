FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
  && npm cache clean --force

COPY src ./src
COPY server ./server

USER node
EXPOSE 17000 17001

CMD ["node", "server/room-server/main.js"]
