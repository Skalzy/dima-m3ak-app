# Dima M3ak — Résidence connectée

App for a retirement home, with two kinds of accounts:

| Account | What it sees |
|---|---|
| **Résident** (resident) | Big, simple home screen: clock and weather, **"J'ai besoin de quelque chose"** (I need something) and **"URGENCE"** buttons, today's medications with a large "J'ai pris" button, the voice companion, the photo slideshow, and one-tap calls to family. |
| **Équipe** (admin / staff) | Dashboard: every resident with an **SOS** button, live alerts (sound + flashing banner for emergencies), "need" requests to take care of, everyone's daily doses (taken / not taken, dose, times) with a "Donné" button, a full profile for each resident, and the home's settings. |

## Getting started

1. Install [Node.js](https://nodejs.org) (LTS), then the dependencies:

   ```bash
   npm install
   cd server && npm install && cd ..
   ```

2. Start the server (API + SQLite database):

   ```bash
   npm run server
   ```

3. In a second terminal, start the app:

   ```bash
   npx expo start
   ```

   Press `w` for the web version, or scan the QR code with Expo Go.

### First login

Copy `.env.example` to `.env` first. On first start, the server creates an administrator account:

- email: `ADMIN_EMAIL` from `.env` (default `admin@dima.local`)
- password: `ADMIN_PASSWORD` from `.env` (8 characters or more). If you leave it empty, the server makes a random password and prints it **once** in its console: write it down.

An admin that still has the old default password `admin123` gets a new one the next time the server starts (printed the same way, or `ADMIN_PASSWORD` if set).

Login tokens are signed with `JWT_SECRET` from `.env`. If it is empty, the server makes a random secret and keeps it in `server/.jwt_secret`. Never commit `.env`, `server/.jwt_secret` or the database (`server/dima_m3ak.db`): they are in `.gitignore`.

Staff then create resident accounts (and other staff accounts) from **Résidents → Nouveau résident**. Residents can't sign themselves up. Medications are managed by staff only: a resident can just tap "J'ai pris" when they take a dose.

Accounts that existed before this update become residents.

### Voice companion (AI)

The companion ("Mon Compagnon") needs an AI key in `.env`, then a server restart:

- `ANTHROPIC_API_KEY`: Claude, recommended. Get a key at https://platform.claude.com (paid, billed per use). The model defaults to `claude-opus-5-5`; set `CLAUDE_MODEL` to change it.
- or `GEMINI_API_KEY`: Google Gemini, used only when no Claude key is set (`GEMINI_MODEL`, default `gemini-2.5-flash`).

With no key, the companion answers from a small set of built-in replies.

What it does:
- Talks in French, English or Arabic (including Maghrebi darija), answering in the language the resident speaks. The flag buttons choose which language the microphone listens for.
- Keeps the whole conversation and remembers personal facts (family names, hometown, tastes…) from one day to the next. These are stored on the server (`companion_messages`, `companion_memories`) and deleted with the resident.
- Can call a family member, record a dose, open the emergency alert, and ask a staff member to come by when the resident feels lonely or needs something (shown on the dashboard as a "Parler à quelqu’un" request).

## How the alerts work

- **Need** (water, food, toilet, blanket, pain, help moving, company, other): the resident taps a picture. The request shows up on the dashboard with the resident's name and room. Staff tap *Je m'en occupe*, and the resident sees "un soignant arrive".
- **Emergency**: a 5-second countdown the resident can cancel, then the alert leaves along with the phone's position. On the dashboard it's a red, flashing banner with the patient's name, an alarm sound, and an **SOS** button.
- **SOS** (from the banner or from any resident's card):
  1. sends every contact of the resident a message saying they need help and that an ambulance has been called, with their position (Google Maps link);
  2. calls the hospital / emergency number set in **Réglages** (112 by default).

### Fully automatic SMS and calls (optional)

With nothing configured, the SOS opens the call to the hospital and a pre-filled SMS to the contacts **on the staff member's phone** (one tap to send). To have the server send the SMS and place the call by itself, add a [Twilio](https://www.twilio.com) account to `.env`:

```
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxx
TWILIO_FROM_NUMBER=+1xxxxxxxxxx
```

Phone numbers must then be in international format (`+212…`, `+33…`).

## Tests

With the server running:

```bash
node server/test_api.mjs
```

The script logs in as admin, creates a test resident, checks medications, needs, emergencies and SOS, then deletes the test resident.

## Changes from the previous version

- Removed the "Scanner le médicament" feature (fake AI medication recognition).
- Removed the resident's SOS button (SOS now belongs to the staff).
- The voice companion's Gemini key now stays on the server (`/api/chat`) instead of in the app.
- Medications have a **dose** field, and their daily counter resets automatically each day.
