# ResQLink – Tamil Nadu Disaster Response Prototype

## Deploy (Vercel)
Upload the contents of this folder to the root of your GitHub repo → import in Vercel (Framework: **Other**, no build command, output `.`).

## Make it multi-device (shared database) — 5 minutes
1. Create a free project at https://supabase.com.
2. SQL editor → paste and run `supabase.sql`.
3. Project Settings → API → copy the **Project URL** and the **anon public** key into `config.js`.
4. Redeploy. The header chip changes from "Demo mode · this browser only" to "Live · shared cloud".

Without keys the app still works, but only between tabs of the same browser.

## The live loop (works across phones once Supabase is configured)
1. **Citizen** opens `https://<your-site>/#citizen` (no login), sends a request, gets an ID and a live tracker.
2. **Officer** (login tab → Officer) sees it at the top of the queue within ~3 s. *Approve & Dispatch* assigns the **nearest free volunteer whose skills match** the need (distance + skill; Edit lets the officer pick another).
3. **Volunteer** (login tab → Volunteer) gets the task, can call the citizen, navigate, Accept → Reached → Resolved, or report *Cannot Reach* (case returns to the officer with the next-nearest volunteer suggested).
4. The citizen's tracker updates at every step.

Escalation: a live report with no officer decision after `ESCALATE_MIN` minutes, or an assigned volunteer who has not accepted after `ACCEPT_MIN`, is tagged **Escalated** and pinned to the top with a red banner.

## Demo PINs
Officer / Volunteer / NGO PIN is `1234` (change in `config.js`). This is a **demo gate**: roles control what screens show, but with the public anon key anyone technical can read the event log. Production needs Supabase Auth + row-level policies per role (volunteers must not see the vulnerable registry), plus encryption/retention rules for phone numbers.

## How data is stored
Every action is an immutable event (`new`, `patch`, `claim`, …) appended to one table. Clients replay events, so officers and volunteers never overwrite each other, and the log doubles as an audit trail. If the network drops, events queue on the device and sync automatically (header chip shows the count).

## Maps, offline, language
- Real map: Leaflet + OpenStreetMap (loaded from CDN). If the CDN is unreachable the app falls back to the old schematic map.
- `sw.js` caches the app shell so it opens offline; map tiles you've already viewed are cached too. Offline actions queue and sync later.
- Citizen form is bilingual (Tamil / English). Voice/Tamil extraction in the simulator uses `/api/extract` with an offline rules fallback.

## What is still synthetic
- The 38 × 10 district incidents, the volunteer roster (3 per district, 8 in Chennai), the vulnerable-household registry, silent-blackout zones and warehouse hubs are generated sample data.
- Dashboard / SitRep numbers are computed from the current queue (including the synthetic scenarios, labelled as such).
- The household registry and its escalations are stored only on the officer's browser (not shared), because it is sensitive data that needs proper access control before it can be shared.
- SMS / WhatsApp / voice-line intake is not connected; the Citizen Simulator and the web form stand in for it.

## Prototype notice
Demonstration system, not an official emergency service. Do not use it to dispatch real responders. In a real emergency call 112.
