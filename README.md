<p align="center"><img src="web/img/icon.svg" width="84" alt=""></p>
<h1 align="center">Cutaway</h1>
<p align="center"><b>A live map of everything your company's IT runs on.</b><br>What you have, what is broken, who is affected and what it costs, on one screen anyone can read.</p>

![The map with one till not answering](docs/img/map.jpg)

Cutaway runs on one machine inside your company. It is made for one to five IT people looking after roughly 10 to 300 systems.

- **One look says it.** "Riverside tills aren't working. 9 people and customers affected." The technical details are one click deeper.
- **Try it first.** Click any system and see what would stop if it did, without touching anything.
- **Go inside the office.** A floor plan with every desk, computer, printer and server rack. See who is on, where someone sits, which switch port they use, and who goes dark if a switch dies.
- **3D or 2D.** One click changes any map or floor between the angled view and a flat plan.
- **All the facts in one place.** IP address, cores, RAM, disk, maker, serial number, supplier, support number, support end date and cost.
- **It keeps watching.** Web pages, ports, ping and certificates. One email per problem, not one per machine, and one more when it works again.
- **Azure included.** Reads your virtual machines and their real costs. Read-only.
- **Plan a change on a copy.** See what a second internet line would cost and what it would protect.
- **Look back.** Drag the timeline to see what the map looked like at 5 PM yesterday.

**It only watches.** There is no restart, stop or change button, and it never stores the passwords of your systems.

![Inside the head office: every desk, who is on, and the server room](docs/img/floor.jpg)

## Start it

You need a machine with [Docker](https://docs.docker.com/get-docker/).

```sh
cp .env.example .env        # then put a long password behind CUTAWAY_DB_PASSWORD
docker compose up -d --build
```

Open http://localhost:8090. The first person there makes the admin account. Then add your first system, or bring in the spreadsheet you already have.

### Look around with a made-up company first

Set `CUTAWAY_DEMO_MODE=true` in `.env`, then, before anyone makes an account:

```sh
docker compose run --rm web demo
docker compose up -d --build
```

Sign in as `andrea@tycjdev.example` with `Cutaway-demo-1`. Nothing in it is real: people, machines and checks are all invented. To start over with your own company, run `docker compose down -v` (this erases the made-up one) and set the demo mode back to `false`.

## Guides

- [Using Cutaway](docs/guide.md): your first map in 15 minutes
- [Installing it for a company](docs/install.md): HTTPS, email alerts, Azure
- [Looking after it](docs/operations.md): backup, restore, updates, lost passwords

## Good to know

- It can only check what its own machine can reach. A branch on a separate network needs a network link.
- Connections between systems are entered by people or a spreadsheet. Nothing is guessed. When a system works although something it "needs" is down, Cutaway says the map may be wrong.
- When the checker stops or loses its own connection, the map says it can't tell instead of showing everything green or red.
- Azure is the only cloud it reads by itself. Systems in other clouds can be added by hand and checked like any other.

## How it is built

| Part | What it does | Made with |
| --- | --- | --- |
| `web/` | The page | Plain JavaScript modules and SVG, no build step |
| `backend/cutaway` | Sign-in, the map, who is affected | Python, FastAPI, SQLAlchemy |
| `backend/cutaway/worker.py` | The checker: tests systems, reads Azure, sends alerts | The same Python code, run as its own service |
| Database | The map, its history and its people | PostgreSQL |

Run the tests with an empty Postgres database in `CUTAWAY_DATABASE_URL`:

```sh
cd backend && pip install -c constraints.txt -e ".[dev]" && alembic upgrade head && pytest
python ../tools/accept.py    # about 5 minutes: really stops a service and waits for the email. Needs its own empty database
```

[MIT license](LICENSE)
