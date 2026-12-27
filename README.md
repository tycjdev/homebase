<p align="center"><img src="web/img/icon.svg" width="84" alt=""></p>
<h1 align="center">Homebase</h1>
<p align="center"><b>See inside your company's IT.</b><br>One live map of every system, desk and camera, with the tickets and changes that belong to them.</p>

![The map with one till not answering](docs/img/map.jpg)

**New here?** [Watch the setup guide](https://youtu.be/MwHkEN5iOJA) or [read it](https://tycj.dev/blog/homebase-company-it-map-guide/).

Homebase runs on one machine inside your company. It is made for one to five IT people looking after roughly 10 to 300 systems.

**See it**

- **One look says it.** "Riverside tills aren't working. 9 people and customers affected." The technical details are one click deeper.
- **Go inside the office.** A floor plan with every desk, computer, printer and server rack. See who is on, where someone sits, and who goes dark if a switch dies. In 3D or flat.
- **See what your cameras see.** Pick one direction or all around, drag to aim it, and the plan shows what is covered and which doors nobody watches. Walls block the view.
- **All the facts in one place.** Addresses, cores, disk, serial numbers, warranty, supplier, support number and cost. Azure machines and their real costs are read by themselves.

**Fix it**

- **Tickets that open themselves.** A switch stops answering, and a ticket is there with the rack slot, the 27 people who lost the network and the supplier's number.
- **Ten calls, one ticket.** Staff get one simple page. If the network is down it says so first, and they join the ticket that is already open.
- **Changes with a yes.** Say what you will touch and see what it could stop before anyone approves it. Alarms stay quiet during approved work.

**Keep it straight**

- **One list of people** behind desks, computers, licences and tickets. When someone leaves, their desk and seats come free in one click.
- **See what is installed.** A small agent on each Windows computer lists its apps and which are out of date. Update one computer or all of them from one page, and see how each went.
- **Try it first.** Click any system and see what would stop if it did, without touching anything.
- **Look back.** Drag the timeline to see what the map looked like at 5 PM yesterday.

**It watches, with one exception.** There is no restart or stop button for your systems, and it never stores their passwords. The one thing it can change is an app on a Windows computer that has the Homebase agent: IT can ask for an update of something already installed. The agent can't run commands or install new apps, and it can be set to only look.

| | |
| --- | --- |
| ![Who lost the network when a switch stopped](docs/img/floor.jpg) | ![What the cameras can and cannot see](docs/img/cameras.jpg) |
| ![A ticket that opened by itself](docs/img/ticket.jpg) | ![The page for everyone outside IT](docs/img/help.jpg) |

## Start it

You need a machine with [Docker](https://docs.docker.com/get-docker/).

```sh
git clone https://github.com/tycjdev/homebase.git && cd homebase
cp .env.example .env        # then put a long password behind HOMEBASE_DB_PASSWORD
docker compose up -d --build
```

Open http://localhost:8090. The first person there makes the admin account. Then add your first system, or bring in the spreadsheet you already have.

### Look around with a made-up company first

Set `HOMEBASE_DEMO_MODE=true` in `.env`, then, before anyone makes an account:

```sh
docker compose run --rm web demo
docker compose up -d --build
```

Sign in as `andrea@tycjdev.example` with `Homebase-demo-1` (admin). With the same password, `marcus@tycjdev.example` works in IT, `priya@tycjdev.example` can only look, and `grace@tycjdev.example` sees what everyone outside IT sees.

Then make something break: click **Engineering switch** on the map and press **Make it stop**. Ten seconds later the desks go dark on the floor plan, a ticket opens, and Grace's page says the network is down.

Nothing in it is real: people, machines and checks are all invented. To start over with your own company, run `docker compose down -v` (this erases the made-up one) and set the demo mode back to `false`.

## Guides

- [Using Homebase](docs/guide.md): your first map in 15 minutes
- [Installing it for a company](docs/install.md): HTTPS, email alerts, Azure, the agent
- [Looking after it](docs/operations.md): backup, restore, updates, lost passwords

## Good to know

- It is made for a small IT team that wants one place, not for a company with separate teams for every process.
- It can only check what its own machine can reach. A branch on a separate network needs a network link.
- Connections between systems are entered by people or a spreadsheet. Nothing is guessed. When a system works although something it "needs" is down, Homebase says the map may be wrong.
- When the checker stops or loses its own connection, the map says it can't tell instead of showing everything green or red.
- The agent is for Windows and updates apps that winget, Windows' own installer, knows. Other apps are listed with their version, marked "Can't check". So are apps someone installed only for themselves and most Microsoft Store apps, because the agent runs as the system account and winget doesn't show it those. Windows updates themselves are left to Windows.
- Azure is the only cloud it reads by itself. Systems in other clouds can be added by hand and checked like any other.

## How it is built

| Part | What it does | Made with |
| --- | --- | --- |
| `web/` | The page | Plain JavaScript modules and SVG, no build step |
| `backend/homebase` | Sign-in, the map, tickets, who is affected | Python, FastAPI, SQLAlchemy |
| `backend/homebase/worker.py` | The checker: tests systems, reads Azure, sends alerts | The same Python code, run as its own service |
| `agent/` | Reports installed apps and updates them | One PowerShell script you can read |
| Database | The map, its history and its people | PostgreSQL |

Run the tests with an empty Postgres database in `HOMEBASE_DATABASE_URL`:

```sh
cd backend && pip install -c constraints.txt -e ".[dev]" && alembic upgrade head && pytest
python ../tools/accept.py    # about 5 minutes: really stops a service and waits for the email. Needs its own empty database
```

[MIT license](LICENSE)
