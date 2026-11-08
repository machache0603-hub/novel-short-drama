FROM node:24-alpine AS fronted-builder
WORKDIR /src
COPY fronted/package.json fronted/package-lock.json ./fronted/
RUN npm ci --prefix fronted
COPY fronted ./fronted
COPY backend/internal/pkg/publicerr/image_notices.json ./backend/internal/pkg/publicerr/image_notices.json
COPY extensions ./extensions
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
COPY deploy/nginx.conf /etc/nginx/site-template.conf
COPY deploy/security-templates /etc/nginx/security-templates
COPY deploy/start-web.sh /start-web.sh
COPY --from=fronted-builder /src/fronted/dist /usr/share/nginx/html
COPY --from=admin-builder /src/admin/dist /usr/share/nginx/html/admin
EXPOSE 80
ENTRYPOINT ["sh", "/start-web.sh"]
