# --- ÉTAPE 1 : Base commune ---
FROM node:22-alpine AS base

WORKDIR /app

# Dépendances d'abord, pour garder le cache Docker tant que package.json ne change pas.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# --- ÉTAPE 2 : Développement (serveur Vite avec hot-reload) ---
FROM base AS dev

EXPOSE 3000
CMD ["npm", "run", "dev"]

# --- ÉTAPE 3 : Compilation du bundle React ---
FROM base AS builder

ARG VITE_MSW=off
ENV VITE_MSW=${VITE_MSW}

RUN npm run build

# --- ÉTAPE 4 : Production (étape par défaut) ---
FROM nginx:1.27-alpine AS prod

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.spa.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]