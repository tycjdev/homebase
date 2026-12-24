# Looking after Homebase

Run these from the folder with `docker-compose.yml`.

## Backup

```sh
./deploy/backup.sh
```

This writes one file to `backups/` and keeps 14 days of them. Run it every night with cron, and copy the folder to another machine:

```
0 2 * * * cd /srv/homebase && ./deploy/backup.sh >> backups/log.txt 2>&1
```

The `.env` file holds your passwords and is not in the backup. Keep a copy of it somewhere safe.

## Restore

```sh
./deploy/restore.sh backups/homebase-20270105-020000.dump
```

It first loads the backup next to the running database, so a broken file changes nothing. The database from before is kept under another name, which the script prints.

## Update

```sh
./deploy/backup.sh
git pull
docker compose up -d --build
```

The database is brought up to date as the web service starts.

## Nobody can sign in

An admin can set a new password for anyone under *Settings*. If no admin can get in:

```sh
docker compose exec web python -m homebase.reset_password you@example.com
```

## Is it healthy?

```sh
docker compose ps                     # all three should say healthy
docker compose logs --tail 50 worker  # what the checker is doing
```

The map itself says so when the checker is late: the headline turns grey and names the time it last looked.

## What is kept, and how long

Problems and gaps are kept for 400 days and alert emails for 90, then removed. The list of changes and the map itself stay until someone deletes them.
