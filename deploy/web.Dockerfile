FROM node:24-alpine AS fronted-builder
WORKDIR /src
COPY fronted/package.json fronted/package-lock.json ./fronted/
RUN npm ci --prefix fronted
COPY fronted ./fronted
COPY .env.example ./.env.example
RUN npm run build --prefix fronted

FROM node:24-alpine AS admin-builder
WORKDIR /src
COPY admin/package.json admin/package-lock.json ./admin/
RUN npm ci --prefix admin
COPY admin ./admin
COPY .env.example ./.env.example
RUN npm run build --prefix admin

FROM nginx:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=fronted-builder /src/fronted/dist /usr/share/nginx/html
COPY --from=admin-builder /src/admin/dist /usr/share/nginx/html/admin
EXPOSE 80
