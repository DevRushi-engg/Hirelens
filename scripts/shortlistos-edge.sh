#!/usr/bin/env bash
# Install or update the ShortlistOS HTTPS edge on the application host.
#
# The app instance only has an Elastic IP, and trusted certificates need a
# hostname. `sslip.io` maps `<ip>.sslip.io` to that IP, so Caddy can obtain a
# real Let's Encrypt certificate without owning a domain.
#
# Usage (on the app instance, or through SSM):
#   sudo ./scripts/shortlistos-edge.sh
#
# Idempotent: rewrites the Caddyfile, then creates or restarts the container.
# Certificates live in the `caddy_data` volume and renew automatically.

set -euo pipefail

PUBLIC_IP="${PUBLIC_IP:-16.4.81.12}"
EDGE_HOST="${EDGE_HOST:-${PUBLIC_IP}.sslip.io}"
UPSTREAM="${UPSTREAM:-172.17.0.1:8000}"   # docker bridge gateway -> published app port
CONFIG_DIR="/opt/shortlistos-edge"
CONTAINER="shortlistos-edge"

install -d "$CONFIG_DIR"

cat > "$CONFIG_DIR/Caddyfile" <<CFG
${EDGE_HOST} {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
	}
	reverse_proxy ${UPSTREAM} {
		header_up X-Forwarded-Proto https
	}
}
CFG

if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
    docker restart "$CONTAINER" >/dev/null
else
    docker run -d --name "$CONTAINER" --restart unless-stopped \
        -p 80:80 -p 443:443 \
        -v "$CONFIG_DIR/Caddyfile:/etc/caddy/Caddyfile:ro" \
        -v caddy_data:/data \
        -v caddy_config:/config \
        caddy:2-alpine
fi

echo "edge configured for https://${EDGE_HOST} -> ${UPSTREAM}"
