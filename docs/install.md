# Installing Cutaway for a company

Pick a machine that is always on and can reach the systems you want to check. 2 cores, 2 GB of memory and 20 GB of disk are plenty for a few hundred systems.

1. Get the files onto it and copy `.env.example` to `.env`.
2. Set `CUTAWAY_DB_PASSWORD` to a long random value, letters and numbers only.
3. Run `docker compose up -d --build`, open http://localhost:8090 on that machine and make the first account right away. Until someone does, anyone who can open the page could.

## Letting others open it, with HTTPS

The map lists your addresses and serial numbers, so don't put it on the internet. Inside your network, put a small proxy with a certificate in front. With [Caddy](https://caddyserver.com) on the same machine it is:

```
cutaway.yourcompany.internal {
    tls internal
    reverse_proxy 127.0.0.1:8090
}
```

Then set `CUTAWAY_BASE_URL=https://cutaway.yourcompany.internal` in `.env` and run `docker compose up -d`. Leave `CUTAWAY_BIND` at `127.0.0.1`.

## Alert emails

Fill in the `CUTAWAY_SMTP_` lines in `.env` and run `docker compose up -d`. In *Settings*, *Send me a test* tells you if it works. Each person chooses under their own account whether they get alerts.

A problem must last a moment (`CUTAWAY_ALERT_AFTER_SECONDS`) before the email goes out. This gives the real cause time to show up, so a dead switch sends one email and not twenty.

Alerts leave through your mail server. If the internet line or the mail server itself is down, they arrive once it is back.

## Azure

Cutaway only reads. Use an account of your own company, and give it nothing more than this:

1. In the Azure portal, under *App registrations*, make one called Cutaway. Note its *client ID* and *tenant ID*.
2. Under *Certificates & secrets*, make a client secret and copy its value. Write down when it expires.
3. On your subscription, under *Access control (IAM)*, give that app two roles: **Reader** and **Cost Management Reader**.
4. Put the four values in `.env` and run `docker compose up -d`:

```
CUTAWAY_AZURE_TENANT_ID=
CUTAWAY_AZURE_CLIENT_ID=
CUTAWAY_AZURE_CLIENT_SECRET=
CUTAWAY_AZURE_SUBSCRIPTIONS=
```

Machines are read every 10 minutes and wait on the *Azure* page until you put them on the map. Costs are read once a day, because Microsoft only updates them a few times a day, and always show when they were read.

"Running" in Azure only means the machine is switched on. Add a check to know that the app on it works.

## The address that always answers

In *Settings*, give the checker one address that is practically never down, such as your router. If that stops answering too, Cutaway knows it lost its own connection and says "we can't tell" instead of reporting everything as broken.
