FROM nginx:1.27-alpine

RUN apk add --no-cache openssl && \
    mkdir -p /etc/nginx/ssl && \
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
      -keyout /etc/nginx/ssl/transcendance.key \
      -out /etc/nginx/ssl/transcendance.crt \
      -subj "/C=FR/ST=Auvergne-Rhone-Alpes/L=Lyon/O=42/OU=Transcendance/CN=localhost"

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80 443
CMD ["nginx", "-g", "daemon off;"]