# Using Cutaway

## Your first map in 15 minutes

1. **Bring in what you have.** *Add*, then *Many, from a spreadsheet*. Any Excel or CSV list with a name column works. You see what will happen to each row before anything is saved. No list? *Add*, then *A system*. Only the name is needed.
2. **Say what needs what.** Click a system, then *Change* next to *It needs*. List the things that would stop it. If two things back each other up, such as two internet lines, mark them as backups of each other.
3. **Say what people use.** On *People*, add things by the name people say: Email, Payroll, the online shop. Pick the systems they run on and who uses them. This is what turns "10.0.0.20 is down" into "Shared files aren't working, 54 people affected".
4. **Add checks.** Click a system, then *Add* next to *Checks*. *Try it now* tells you at once if it works.

## Which check to pick

| Check | Good for | What it proves |
| --- | --- | --- |
| Open a web page | Websites, web apps | The app really answers. The strongest one |
| Knock on a port | Databases, file servers, mail | Something is listening there |
| Ping it | Switches, routers, printers | The machine is on the network |
| Watch a certificate | Any https address | It won't run out without a warning |

A system counts as down after three failed tries in a row, so one lost packet doesn't alarm anyone.

## What the colors mean

| On the map | Meaning |
| --- | --- |
| Red | We tested it and it didn't answer |
| Amber | Something it needs is down, or it is slow or needs a look |
| Normal with a green light | Tested, and it works |
| Normal with a hollow light | Nobody is checking it |
| Grey | We can't tell right now, because the checker is late or lost its own connection |

## The five views

The buttons above the map change what it shows. **Health** is the normal one. **Cost** makes expensive systems tall. **IP address** prints every address. **Cores and RAM** shows size. **Support** shows whose support runs out soon.

## 3D or 2D

The switch at the top right of a map or floor changes between the angled view and a flat plan. Your browser remembers which one you like.

## The floor plan

Double-click your office on the map, or open **Floor plan**. It is made for a computer screen.

**Draw it.** Open the office on the map and press **Draw its floor plan**. If you have a picture of the plan, add it: crop it to the outer walls and give the building's width in metres. Then:

1. Pick **Room** and drag from corner to corner over the picture.
2. Pick **Desk**, say how many and how they are named (for example `E-`), and click where the row goes. They number themselves.
3. Press **Fill desks from a spreadsheet** and paste the cells you already have: desk, person, computer, IP address, switch, port and so on.

Everything is saved as you go. Ctrl+Z takes back your last steps, up to 40, until you leave editing.

**Read it.** The buttons on top change what the desks show: who is on, teams, warranty, network, IP address. Click a desk for its computer and its way to the network: wall socket, switch, port. Click a switch in the list to see everyone on it, and **Pretend it stopped** to see who would lose the network. Click a rack to see what sits in which slot.

**On or off.** Cutaway pings the desk computers with an IP address every five minutes. A computer that is off is normal, so this never raises an alarm or sends an email. Some computers ignore pings because of their firewall and look off while they are on.

**Names.** An admin can hide who sits where from people who can only look: **Settings**. They still see which desks are taken.

## What if it stops?

Click a system, then *Try it on the map*. Everything that would stop turns amber and the headline says who would notice. Nothing real is touched.

## Planning a change

*Plans*, then *Plan a change* gives you a copy of today's map. Add, remove or move things, or click a system and choose *Add a backup of it*. The panel compares the monthly cost and the **weak spots**: single systems that stop people working all by themselves. *Print* makes a page for your manager.

A plan never changes the real map. When the work is done, update the real one by hand.

## Keeping it true

- Each system shows when someone last said it is *Still right*.
- *Systems*, then *Missing details* lists what still needs filling in.
- Bringing in a newer spreadsheet updates systems with the same name in the same place. It never deletes any.

## Who can do what

| | Look | Edit the map | People and settings |
| --- | --- | --- | --- |
| Can look | Yes | | |
| Can edit | Yes | Yes | |
| Admin | Yes | Yes | Yes |

Everyone who signs in sees the whole map, addresses included. Don't write passwords in the notes.
