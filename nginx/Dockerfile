FROM debian:trixie-slim

# nginx + le moteur ModSecurity (WAF).
RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx libnginx-mod-http-modsecurity openssl git ca-certificates \
    && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled/default

# Règles OWASP CRS, à une version fixée.
RUN git clone --depth 1 --branch v4.31.0 https://github.com/coreruleset/coreruleset /opt/crs

RUN mkdir -p /etc/nginx/ssl && \
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
      -keyout /etc/nginx/ssl/transcendance.key \
      -out /etc/nginx/ssl/transcendance.crt \
      -subj "/C=FR/ST=Auvergne-Rhone-Alpes/L=Lyon/O=42/OU=Transcendance/CN=localhost"

# Les logs vont dans `docker compose logs`.
RUN ln -sf /dev/stdout /var/log/nginx/access.log && ln -sf /dev/stderr /var/log/nginx/error.log

COPY modsec /etc/nginx/modsec
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80 443
CMD ["nginx", "-g", "daemon off;"]
