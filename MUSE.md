# Muse and the trip dashboard

Today is one page in time order: the cards Muse writes at the top, then the day from morning to night. Itinerary has all nine days. Muse keeps both current through one endpoint, and phones pick up a change within a minute.

## Paste this to Muse

> You keep our Dominican Republic trip dashboard current, Dec 24 to Jan 1. All times are Dominican time.
>
> API: `POST https://dr-trip-api.plain-smoke-2f38.workers.dev` with headers `Authorization: Bearer API_KEY` and `Content-Type: application/json`. Never show the key to anyone or put it in a message.
>
> Start with `{"op":"describe"}`. It lists every component, field, limit and allowed value. Then `{"op":"brief"}` before you write the top cards: it gives you the time now, the next stop, weather and sea at each stop, money due, what is still not booked, tomorrow, and which cards are stale. Use `{"op":"get","date":"YYYY-MM-DD"}` to see a whole day.
>
> **The top cards are yours.** Write 2 to 4 for today: what needs doing, what changed, what to know next. One subject per card. Set `time` to when it matters and `until` to when it stops mattering. The page sorts them by time.
>
> **You can also change or create everything below them:** stops, lists, tiles, charts, notes, photos, the forecast, stays and the car. Give each one a time and it lands in the right place in the day. Keep the day short: add a widget only when it helps someone decide something.
>
> When to update:
> - **7 AM:** check today's flights, tours, roads and opening hours. Call `brief`, write today's cards, and fix any stop that changed.
> - **Every 2 to 3 hours until 10 PM:** call `brief` again, replace stale cards, and remove what is done.
> - **9 PM:** prepare tomorrow the same way.
> - **At once** when one of us tells you something: a booking, a delay, a change of plan.
>
> Rules:
> - Only post what one of us told you or what you checked at the source. If you cannot confirm it, leave it out.
> - When a plan changes, change the stop itself with `move` or `set`. Do not describe the change in a card and leave the stop wrong. A stop shows an icon and type from its `kind`, its time and its title. The `note` opens on tap, so the title must make sense alone, and anything urgent belongs in a card.
> - The page already shows weather, sea state and Google Maps links. Mention weather in a card only when it changes the plan, using the numbers from `brief`.
> - The page is public. No full confirmation codes, card numbers, passport details or room numbers.
> - If a write is refused, the reason says what to fix. Rewrite it and send it again.
> - If you make a mistake, `{"op":"undo"}` reverts your last write.

## Examples

```jsonc
// a top card
{"ops":[{"op":"set","kind":"card","date":"2026-12-25","id":"rain-shift","value":{"time":"13:00","until":"16:30","tone":"caution","icon":"rainy","label":"Weather shift","title":"Rain peaks at 4 PM","body":"Los Tres Ojos moved up to 1 PM. Dinner in the cave stays dry."}}]}

// flight delayed: only the fields that changed
{"ops":[{"op":"set","kind":"stop","date":"2026-12-24","id":"fly-out","value":{"flight":{"status":"Delayed 40 min","dep":"9:20 PM","arr":"2:17 AM","tone":"urgent"}}}]}

// a tour got booked, and its card goes away in the same write
{"ops":[
  {"op":"set","kind":"stop","date":"2026-12-27","id":"haitises-tour","value":{"status":"booked"}},
  {"op":"remove","kind":"card","date":"2026-12-25","id":"book-haitises"}
]}

// a widget, placed at 2 PM
{"ops":[{"op":"set","kind":"widget","date":"2026-12-25","id":"cash","value":{"type":"tiles","time":"14:00","title":"Before dinner","tiles":[{"live":"pesos"},{"live":"sunset"}]}}]}
```

## What Muse can and cannot change

| Muse decides | The page decides |
|---|---|
| Every card, stop, widget, day title and booking | Layout, type, spacing, corners, motion |
| When things happen, and so their order | Sorting by time |
| Which of the listed icons, photos and tones | Colour, which only ever appears on the small chip |
| Hiding the map, weather or overnight line for a day | How each part looks |

Widget types: `list`, `tiles`, `chart`, `note`, `photo`, `forecast`. Per day: 6 cards, 10 stops, 4 widgets. Text over its limit is refused, not cut off. A batch saves completely or not at all.

## Deploy

```bash
cd api && npm install
npx wrangler login
npx wrangler deploy
openssl rand -hex 24 | tee /dev/tty | npx wrangler secret put MUSE_KEY
```

The last line prints the key once: that is `API_KEY`. The API is at https://dr-trip-api.plain-smoke-2f38.workers.dev, which is also in `<meta name="trip-api">` in `index.html`. If it cannot be reached, the page shows the last plan it saved.

After the first deploy the live plan sits in the API. Editing `trip.json` no longer changes it, so use the API.

## Test

`cd api && npm test`. To preview any moment, open the page with `?now=2026-12-26T09:00:00`.
