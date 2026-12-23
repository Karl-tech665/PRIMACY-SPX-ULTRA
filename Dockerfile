FROM node:22-bookworm-slim

WORKDIR /app

# git is REQUIRED: Baileys installs its "libsignal" dependency straight from
# GitHub, and the slim Node image does not include git. Without it,
# "npm install" aborts and the bot never builds.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       git \
       python3 \
       make \
       g++ \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# npm sometimes rewrites GitHub URLs to ssh, which has no keys inside a
# container. Force plain https so the install works anywhere.
RUN git config --system url."https://github.com/".insteadOf "ssh://git@github.com/" \
    && git config --system --add url."https://github.com/".insteadOf "git@github.com:" \
    && git config --system --add url."https://github.com/".insteadOf "git://github.com/"

COPY package*.json ./
COPY .npmrc ./

RUN npm install --omit=dev --no-audit --no-fund

COPY . .

ENV NODE_ENV=production

# The bot runs as the unprivileged "node" user, so the session folder must
# exist and belong to it, otherwise WhatsApp credentials cannot be saved.
RUN mkdir -p /app/session \
    && chown -R node:node /app

EXPOSE 3000

USER node

CMD ["node", "index.js"]
