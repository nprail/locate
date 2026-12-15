# Synology NAS (Container Manager)

Run CirclePin on a Synology NAS with the **Container Manager** package. You will run the app and its Postgres database as
one *Project* from two small files, using the prebuilt image from GitHub Container Registry (no source code or build
on the NAS), and put DSM's reverse proxy in front for HTTPS.

> **Not yet tested on a real Synology.** These steps follow Synology's documented Container Manager workflow and the
> app's own Docker setup, which is tested elsewhere. If a screen or menu name differs on your DSM version, the intent
> of each step should still be clear. Corrections are welcome.

## What you need

- **DSM 7.2 or later** with the **Container Manager** package (it replaced the older "Docker" package). Install it
  from Package Center. Only some models support it; check Synology's list for yours.
- About 2 GB of free RAM. Logging in briefly uses 64 MiB for password hashing.
- For phones: a **domain name** pointing at your NAS (a Synology DDNS name such as `yourname.synology.me` works) and
  your router forwarding ports **80 and 443** to the NAS. Phones need HTTPS, so you will set up the reverse proxy in
  step 6. (A Cloudflare Tunnel instead needs no open ports; see [Self-hosting](DEPLOYMENT.md).)

## 1. Get the two files

1. In DSM, open **File Station**. Under the `docker` shared folder (create it in **Control Panel → Shared Folder**
   if it doesn't exist), create a folder named `circlepin`.
2. On your computer, download these two files and upload them into `docker/circlepin`:
   - [`docker-compose.yml`](https://raw.githubusercontent.com/nprail/locate/main/docker-compose.yml)
   - [`.env.example`](https://raw.githubusercontent.com/nprail/locate/main/.env.example), then rename it to `.env`

   (Right-click each link and choose Save Link As. A hidden `.env` file can be awkward on some computers; step 2 has a
   fallback.)

## 2. Set your passwords and address

Edit `.env` (with DSM's Text Editor package, or on your computer before uploading) so it contains:

```
POSTGRES_PASSWORD=pick-a-long-random-password
PUBLIC_URL=http://192.168.1.50:8080
```

- Use a strong `POSTGRES_PASSWORD`. **Set it before the first start**: Postgres stores it the first time it creates its
  data, and changing the variable later won't change it.
- `PUBLIC_URL` is the address people use. Use your NAS's LAN address for now; you will change it to your `https://`
  domain in step 6. Invite links are built from it.

If DSM hides or won't take the dot-file, you can instead edit `docker-compose.yml` and write the two values directly
under the `app` service's `environment:` (and `POSTGRES_PASSWORD` under `db`).

## 3. Create the project

1. Open **Container Manager → Project → Create**.
2. **Project name:** `circlepin`. **Path:** `/docker/circlepin`, the folder with the two files.
3. **Source:** choose **Use existing docker-compose.yml** (DSM offers this because the file is in the folder).
4. Click **Next** through the web portal page (skip it) and **Done**.

Container Manager now pulls the app image (`ghcr.io/nprail/locate`) and Postgres, which takes a minute or two. Progress
is shown in the project's log. When it finishes you will see two running containers: the app and its database (`db`).

If another package already uses port 8080, change the app's mapping in `docker-compose.yml` to `"8081:8080"` and use
8081 below.

## 4. Create your household

Browse to `http://<NAS address>:8080` from a computer on your network. The first visit asks you to create the
household and the admin account. Then **People → Invite** gives a link and QR code for each family member. This works
over plain HTTP on your LAN for testing, but the phone apps need HTTPS for real use.

## 5. (Optional) Get a certificate

In **Control Panel → Security → Certificate → Add**, choose **Add a new certificate → Get a certificate from
Let's Encrypt** and enter your domain. DSM needs port 80 reachable from the internet to validate it. If you already have
a certificate for the domain, skip this.

## 6. HTTPS with DSM's reverse proxy

1. **Control Panel → Login Portal → Advanced → Reverse Proxy → Create.**
2. Fill in:
   - **Description:** `CirclePin`
   - **Source:** protocol `HTTPS`, hostname `locate.example.com` (your domain), port `443`
   - **Destination:** protocol `HTTP`, hostname `localhost`, port `8080`
3. Open the **Custom Header** tab, click **Create → WebSocket**, and save. This adds the headers the live map needs. Without
   it the map only updates when you reload.
4. In **Control Panel → Security → Certificate → Settings**, make sure your certificate is assigned to the new
   `CirclePin` entry.
5. Edit `.env` and set `PUBLIC_URL=https://locate.example.com`. Then in **Container Manager → Project**, select
   `circlepin` and choose **Action → Stop**, then **Start**.

If DSM's firewall is on, allow ports 80 and 443. Don't use **QuickConnect** for this: it can't proxy the phone apps.

Check it: open `https://locate.example.com` from outside your network (for example on mobile data). Then, in the iOS or
Android app, enter that address and sign in or join with an invite.

DSM's reverse proxy closes idle connections after about a minute, but the server pings live connections every 30
seconds, so the live map stays connected.

## Backups

All of CirclePin's data is in `docker/circlepin/data/postgres`. Don't rely on copying that folder while the database is
running, because the copy may be unusable. Make a regular database dump instead:

1. **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script.**
2. **General:** user `root`. **Schedule:** daily. **Task Settings → Run command:**

   ```
   docker exec circlepin-db-1 pg_dump -U hearth hearth > /volume1/backups/circlepin-$(date +%F).sql
   ```

   Check the database container's exact name under **Container Manager → Container** and adjust `circlepin-db-1`. Make
   sure the target folder exists. Then include that folder in your Hyper Backup task.
3. To restore: `docker exec -i circlepin-db-1 psql -U hearth hearth < backup.sql` on an empty database.

## Updating

In **Container Manager → Project**, select `circlepin`, choose **Action → Stop**, then **Start**. The compose file is set to
always pull, so starting fetches the newest image, and database migrations run automatically. To stay on a specific
version instead, change `:latest` in `docker-compose.yml` to a tag such as `:1.2.3` (see [Self-hosting](DEPLOYMENT.md)).

## Troubleshooting

- **Logs:** Container Manager → Project → `circlepin` → select the container → **Log**. The app logs a line for each
  problem; a database error at startup usually means a wrong `POSTGRES_PASSWORD` (see below).
- **Wrong or "localhost" invite links:** `PUBLIC_URL` isn't set to your public `https://` address.
- **Map doesn't update live:** the WebSocket custom header is missing from the reverse proxy entry (step 6).
- **App can't reach the server:** check you used `https://` and your domain, that ports 80/443 are forwarded, and that
  the certificate is assigned to the proxy entry.
- **Changed `POSTGRES_PASSWORD` and now the app can't connect:** Postgres keeps the password from first start. Either
  put the old password back, or, if you have no data yet, stop the project, delete the `data/postgres` folder in
  File Station, then start it again.
- **Push notifications:** optional, and not part of this setup. See [Push notifications](PUSH.md) to add a relay.
