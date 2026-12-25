# Image de l'API pour Cloudflare Containers (linux/amd64 exigé par Cloudflare).
# Construite par Workers Builds à chaque déploiement (npx wrangler deploy), ou en local :
#   docker build --platform linux/amd64 -t scolarite .

# --- Compilation : dépendances complètes, build Nest, puis seulement celles de production.
FROM --platform=linux/amd64 node:26-slim AS compilation
WORKDIR /app
# Node 25+ ne fournit plus corepack : pnpm s'installe avec npm, en version fixe.
RUN npm install -g pnpm@12.23.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN pnpm build && pnpm prune --prod

# --- Exécution : dist, pages web, dépendances de production ; utilisateur sans droits.
FROM --platform=linux/amd64 node:26-slim
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=compilation /app/package.json ./
COPY --from=compilation /app/node_modules ./node_modules
COPY --from=compilation /app/dist ./dist
COPY public ./public
COPY pages ./pages
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
