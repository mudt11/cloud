FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:stable-alpine AS runner
COPY nginx.conf /etc/nginx/minibank.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/

ENTRYPOINT ["nginx", "-c", "/etc/nginx/minibank.conf", "-g", "daemon off;"]
