# Deployment

The server speaks **plain HTTP** on `PORT` and never touches certificates. Put something in
front that terminates TLS. Phones need HTTPS for background location and push to behave.

Whatever you use, set `PUBLIC_URL` to the public https address (it builds invite links) and make
sure the proxy:

- forwards the **WebSocket** at `/v1/live` (live map),
- sets `X-Forwarded-For` / `X-Forwarded-Proto`, and the proxy's address is covered by `TRUSTED_PROXIES`
  (the default covers private and loopback ranges, which fits Docker networks and local tunnels),
- allows request bodies up to about 1 MB (position batches).

Run **one** app instance (live updates use in-memory fan-out).

Running on a Synology NAS? Follow [Synology NAS (Container Manager)](SYNOLOGY.md) instead.

## Caddy

```caddyfile
locate.example.com {
    reverse_proxy app:8080
}
```

Caddy gets certificates automatically and proxies WebSockets with no extra config.
To run Caddy in the same compose file, add a `caddy:2` service on the same network
with the Caddyfile mounted, and drop the `ports:` mapping from `app`.

## nginx

```nginx
server {
    listen 443 ssl;
    server_name locate.example.com;
    # ssl_certificate / ssl_certificate_key ...

    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # WebSocket
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }
}
```

## Cloudflare Tunnel

No open ports needed. In the Zero Trust dashboard create a tunnel with a public hostname
`locate.example.com` pointing to `http://app:8080` (or `http://localhost:8080` if `cloudflared`
runs on the host). WebSockets work by default. Or add it to compose:

```yaml
  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${TUNNEL_TOKEN}
```

Don't put Cloudflare Access (or any login wall) in front of `/v1/*`: the phone apps can't pass it.

## Push notifications (optional)

Without push, the apps still get live updates while they are running. For alerts when the app is closed, run the
[push relay](../relay/README.md) (it holds your Apple and Google credentials) and point the server at it:

```yaml
  relay:
    build: { context: ., dockerfile: relay/Dockerfile }
    restart: unless-stopped
    environment:
      RELAY_KEYS: ${PUSH_RELAY_KEY}
      APNS_KEY_FILE: /run/apns.p8
      APNS_KEY_ID: XXXXXXXXXX
      APNS_TEAM_ID: XXXXXXXXXX
      APNS_TOPIC: app.hearthlocate.HearthLocate
    volumes:
      - ./AuthKey_XXXXXXXXXX.p8:/run/apns.p8:ro
```

Then set `PUSH_RELAY_URL: http://relay:8081` and `PUSH_RELAY_KEY: ${PUSH_RELAY_KEY}` on the `app` service. The relay has no
TLS of its own; keep it on the compose network, or put a proxy in front if it is reachable from elsewhere. Today only
iOS receives pushes (see [Push notifications](PUSH.md)).

## Backups

All state is in Postgres, stored in `./data/postgres` next to `docker-compose.yml`. Back it up with a dump, which is safe
while the database runs (copying the folder of a running database is not):
`docker compose exec db pg_dump -U hearth hearth > backup.sql`.

## Upgrades

`docker compose pull && docker compose up -d`. Migrations run automatically on boot.

### Images

Every push to `main` publishes images to GitHub Container Registry, for both `amd64` and `arm64`:

- `ghcr.io/nprail/locate:latest` is the server (with the web app). `:sha-<commit>` pins an exact build, and release tags
  (`v1.2.3`) also publish `:1.2.3` and `:1.2`. To stay on a version, change the tag in `docker-compose.yml`.
- `ghcr.io/nprail/locate-relay:latest` is the [push relay](../relay/README.md).

The packages are public, so no login is needed to pull them.

### Building from source

Clone the repo and add the build override, which replaces the pulled image with one built from your checkout:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

## Security notes

- Passwords are hashed with argon2id; device tokens are stored as SHA-256 hashes and can be revoked
  (Settings → Your devices; admins can revoke anyone's through the API).
- Login, setup, and invite endpoints are rate limited per client IP, which is only meaningful if
  `TRUSTED_PROXIES` is right. Check by logging in and looking at `remoteAddress` in the server log.
- Invite links are single-use and expire after `INVITE_TTL_HOURS`. Treat them like a password until used.
