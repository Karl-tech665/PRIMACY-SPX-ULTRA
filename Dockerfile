# Direct Docker deployment for PRIMACY SPX ULTRA
FROM node:20-bookworm-slim

WORKDIR /app

# Native build tools are available if an npm dependency needs compilation.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install production dependencies before copying the bot source.
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

# The build context must contain the extracted bot source (index.js,
# package.json, commands/, utils/, config/, public/, assets/, etc.).
COPY . .

ENV NODE_ENV=production

# The bot listens on process.env.PORT, falling back to 3000.
EXPOSE 3000

# Run without root privileges; keep the working directory writable for sessions.
RUN chown -R node:node /app
USER node

CMD ["node", "index.js"]
