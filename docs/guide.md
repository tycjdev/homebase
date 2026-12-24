# Using Homebase

## Your first map in 15 minutes

1. **Bring in what you have.** *Add*, then *Many, from a spreadsheet*. Any Excel or CSV list with a name column works. You see what will happen to each row before anything is saved. No list? *Add*, then *A system*. Only the name is needed.
2. **Say what needs what.** Click a system, then *Change* next to *It needs*. List the things that would stop it. If two things back each other up, such as two internet lines, mark them as backups of each other.
3. **Say what people use.** On *People*, then *What they use*, add things by the name people say: Email, Payroll, the online shop. Pick the systems they run on and who uses them. This is what turns "10.0.0.20 is down" into "Shared files aren't working, 54 people affected".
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

**On or off.** Homebase pings the desk computers with an IP address every five minutes. A computer that is off is normal, so this never raises an alarm or sends an email. Some computers ignore pings because of their firewall and look off while they are on.

**Cameras.** Pick **Camera**, choose *One direction* or *All around*, and click where it hangs. R turns it. Click a camera to set where it points, how wide and how far it sees, or drag the two dots on the plan. The light on the floor is what it can see: walls and closed doors stop it, glass does not. The **Cameras** view darkens everything no camera sees and lists the doors nobody watches. When desks are in view it tells you, because the people there should know. This is worked out from the walls. Tall furniture can hide more, so check the real picture too.

**Names.** An admin can hide who sits where from people who can only look: **Settings**. They still see which desks are taken.

## Tickets

**From people.** Staff who can sign in get one simple page: say what is broken or needed, add a picture, follow what happens. While they type, matching guides come up. When something is down that touches them, the page says so first, and *I have this too* joins them to it instead of making another ticket.

**From the map.** When a system stops answering, a ticket opens by itself with what was seen, who is affected, where the machine stands and the supplier's number. If it answers again before anyone took the ticket, the ticket closes itself. If someone is working on it, it says the system is back and waits for them to mark it solved. Everyone who joined hears it.

**Working on one.** *I take it* puts your name on it. *Only IT can read this* makes a private note. *Wait for their answer* stops the clock, and it starts again when they write back. Late is counted in working hours only. Set those, and how fast each kind should be solved, in **Settings**.

**Guides** are short answers you write once. Untick *Everyone can read it* for notes only IT should see.

## Changes

Before you touch a real system, open **Changes**, then *Plan a change*. Pick what you will touch and you see what it could stop and for whom. *Try it on the floor plan* shows the desks. Write the way back, then *Ask for a yes*. Another admin approves it. While approved work is going on, no alarm goes off for those systems; if they are still down when the time is up, it does.

## Computers, licences and people

- **Computers** lists every computer and device: at a desk, carried around or spare on the shelf. *Put on a desk* swaps a spare in, and the old one becomes the spare.
- **Licences** shows seats used, cost and the date each one renews.
- **People** is one list for desks, tickets and licences. When someone leaves, *They left* frees their desk and seats, closes their sign-in and tells you which computer to collect.

## Apps on every computer

*Equipment*, then **Apps**, shows what is installed on the computers that have the Homebase agent.

- **To update** lists the apps with a newer version and the computers that are behind. *Update* lets you pick the computers. Try one first, then the rest.
- **All apps** answers "who still has this?". Click an app for its computers and versions.
- **Updates** shows how each one went, and says in plain words why one failed.

Click a computer's name for everything on it, its disk space and *Check now*.

What to expect:

- The agent asks for work every five minutes, so an update starts within that time, or when the computer is next on. After a week it is dropped.
- An open app may be closed by its own installer, or the update fails and says so. Nobody at the computer is warned first, so tell people or do it after hours.
- Asking for an update accepts that app's licence terms on that computer.
- Apps without a *Newest* version are not known to winget, or someone installed them only for themselves. Update those the usual way.

A computer that is on this page but not on your list has a button to add it. The agent fills in the maker, model, serial number and Windows version when they are empty, and never changes what someone wrote.

## What if it stops?

Click a system, then *Try it on the map*. Everything that would stop turns amber and the headline says who would notice. Nothing real is touched.

## Drawing a future map

*Changes*, then *Plans*, is for bigger ideas. *Plan a change* there gives you a copy of today's map. Add, remove or move things, or click a system and choose *Add a backup of it*. The panel compares the monthly cost and the **weak spots**: single systems that stop people working all by themselves. *Print* makes a page for your manager.

A plan never changes the real map. When the work is done, update the real one by hand.

## Keeping it true

- Each system shows when someone last said it is *Still right*.
- *Systems*, then *Missing details* lists what still needs filling in.
- Bringing in a newer spreadsheet updates systems with the same name in the same place. It never deletes any.

## Who can do what

| | Ask IT | Look at everything | Tickets, map, floor plans, app updates | Approve changes, settings, sign-ins, agents |
| --- | --- | --- | --- | --- |
| Staff | Yes | | | |
| Can look | Yes | Yes | | |
| IT, can edit | Yes | Yes | Yes | |
| Admin | Yes | Yes | Yes | Yes |

Staff only ever see their own requests, the guides for everyone and trouble that touches them. Everyone else who signs in sees the whole map, addresses included. Don't write passwords in the notes.
