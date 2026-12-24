# Installing Homebase for a company

Pick a machine that is always on and can reach the systems you want to check. 2 cores, 2 GB of memory and 20 GB of disk are plenty for a few hundred systems.

1. Get the files onto it and copy `.env.example` to `.env`.
2. Set `HOMEBASE_DB_PASSWORD` to a long random value, letters and numbers only.
3. Run `docker compose up -d --build`, open http://localhost:8090 on that machine and make the first account right away. Until someone does, anyone who can open the page could.

## Letting others open it, with HTTPS

The map lists your addresses and serial numbers, so don't put it on the internet. Inside your network, put a small proxy with a certificate in front. With [Caddy](https://caddyserver.com) on the same machine it is:

```
homebase.yourcompany.internal {
    tls internal
    reverse_proxy 127.0.0.1:8090
}
```

Then set `HOMEBASE_BASE_URL=https://homebase.yourcompany.internal` in `.env` and run `docker compose up -d`. Leave `HOMEBASE_BIND` at `127.0.0.1`.

## The agent on Windows computers

The agent tells Homebase what is installed and updates apps when IT asks. It needs the HTTPS address from above, and Windows 10 or 11.

1. In Homebase open *Equipment*, *Apps*, then *Set up a computer*. You get one line that works for seven days, on any number of computers.
2. On the computer, open PowerShell as administrator and paste it. The computer shows up within a minute or two.
3. For many computers, run the same line with the tool you already use, such as Group Policy or Intune. It must run as administrator or as the system account.

With Caddy's `tls internal` the computers must trust Caddy's root certificate first. Otherwise the line stops with a certificate error. Don't switch that check off: it is what proves the computer talks to your Homebase.

What it puts on the computer: the script and its settings in `C:\Program Files\Homebase Agent`, and a scheduled task called *Homebase Agent* that runs as the system account every five minutes. It opens no port.

- **See what it sends** before you install it, on any computer: download `https://your-homebase/agent.ps1`, read it, and run it with `-Show`. Nothing is sent.
- **Only look:** add `-LookOnly` to the line, or tick it in Homebase. That computer then refuses updates, whatever Homebase asks.
- **Newer agent:** run a new line. The computer stays the same one in Homebase.
- **Remove it,** as administrator:

```powershell
& "$env:ProgramFiles\Homebase Agent\homebase-agent.ps1" -Uninstall
```

Whoever can sign in to Homebase as IT can update apps on these computers, and the agent installs what the winget catalog offers. Give edit rights only to people who may do that. Whoever controls the Homebase machine controls the script new computers download, so look after that machine like any other admin machine.

## Alert emails

Fill in the `HOMEBASE_SMTP_` lines in `.env` and run `docker compose up -d`. In *Settings*, *Send me a test* tells you if it works. Each person chooses under their own account whether they get alerts.

A problem must last a moment (`HOMEBASE_ALERT_AFTER_SECONDS`) before the email goes out. This gives the real cause time to show up, so a dead switch sends one email and not twenty.

Alerts leave through your mail server. If the internet line or the mail server itself is down, they arrive once it is back.

## Azure

Homebase only reads. Use an account of your own company, and give it nothing more than this:

1. In the Azure portal, under *App registrations*, make one called Homebase. Note its *client ID* and *tenant ID*.
2. Under *Certificates & secrets*, make a client secret and copy its value. Write down when it expires.
3. On your subscription, under *Access control (IAM)*, give that app two roles: **Reader** and **Cost Management Reader**.
4. Put the four values in `.env` and run `docker compose up -d`:

```
HOMEBASE_AZURE_TENANT_ID=
HOMEBASE_AZURE_CLIENT_ID=
HOMEBASE_AZURE_CLIENT_SECRET=
HOMEBASE_AZURE_SUBSCRIPTIONS=
```

Machines are read every 10 minutes and wait on the *Azure* page until you put them on the map. Costs are read once a day, because Microsoft only updates them a few times a day, and always show when they were read.

"Running" in Azure only means the machine is switched on. Add a check to know that the app on it works.

## The address that always answers

In *Settings*, give the checker one address that is practically never down, such as your router. If that stops answering too, Homebase knows it lost its own connection and says "we can't tell" instead of reporting everything as broken.
