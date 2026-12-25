# Bragster for Garmin

A Connect IQ app for the Forerunner 265, written in Monkey C.

- **Next bus** – a glance with the next buses from the nearest pinned stop. Open
  it to see all pinned stops, the nearest first. START changes to the stops around
  you that aren't pinned. Green times are live, gray ones are the timetable.
  Lines are in AtB's or Ruter's own colours.
  In Trondheim, it also says whether a bus goes to sentrum (blue) or comes from it
  (gray), worked out from its route in `src/utils/sentrum.ts`.
- **My trip** – the trip you follow in the phone app, like on its Lock Screen: where to
  walk, which bus to take, when to get off, and countdowns to them. The ring around
  the screen fills up as the bus gets closer. During a trip, the glance shows it too,
  and opens it.
- **Padel** – keeps the score of the game you're in, in one of two ways, and can
  record the session as a padel activity. Hold UP while playing to change way.
  - **Final scores** – a round at a time with all its courts, where you only enter
    how each match ended. The result, with how much each player's ELO changed, is
    shown for a few seconds before the next pairings. Each round is a lap.
  - **Count points** – your match, point by point. Each match is a lap.

| Button | With final scores |
|---|---|
| UP / DOWN | To another court, and past the last one to the next round |
| START / tap a court | Enters its score, or edits the one it has |
| BACK | End the activity, or leave |

| Button | While counting points |
|---|---|
| UP / tap the top half | A point to the team at the top (your opponents) |
| DOWN / tap the bottom half | A point to the team at the bottom (yours) |
| BACK | Takes back the last point. Without points: end the activity, or leave |
| START | Saves the score when all points are played, otherwise opens the menu |

When entering a score, UP and DOWN (or tapping a half) give that team one more
point and the other one less, and START saves it. The gray numbers before a match
are the teams' ELO ratings. There's no ELO in games that don't track it.

Editing a score is all in orange, with the score it replaces. While counting points,
it's **Edit last score** in the menu. The latest rounds can be edited, older ones only
on the phone. In a Mexicano, the next round is drawn again if it hasn't started.

The time is at the top and your heart rate at the bottom, whether or not an
activity is recorded.

Your team is at the bottom when your name is linked to your account in the
padel space. Only the owner and hosts of the space can save scores.

## How it talks to the website

The watch goes through the phone to `src/app/api/watch/*` on the website. It
signs in with a code: the watch shows it, and you enter it in the phone app
under **Profile → Garmin watch**. That gives the watch a token which only works
for those routes, and which stops working when you unlink the watch.

Scores are kept on the watch until the website says what happened to them, so
none are lost without a connection. A score that has already been entered on
the phone is never replaced, and an edit only replaces the score it was made from.

Pinned stops are sent from the phone app once a watch is linked. The watch sorts
them by itself. Where you are is only sent when you open the nearby stops, to find
them, and isn't stored.

The phone sends a trip when something changes, and at least every minute. The watch
fetches it every 8 seconds while it's on the screen, and says when it was last sent if
that was more than 3 minutes ago.

Departures from nearby stops are fetched for the stop on the screen and the one
after it, not for the whole list.

## Building

1. Install the [Connect IQ SDK Manager](https://developer.garmin.com/connect-iq/sdk/),
   sign in, and download the latest SDK and the Forerunner 265.
2. Run `./build.sh`. The first time, it makes a signing key (not checked in).

`./build.sh test` runs the unit tests in the simulator.

To try it against a local website, change `BASE_URL` in `source/Api.mc` to
`http://localhost:3000`, and turn off **Settings → Use Device HTTPS
Requirements** in the simulator. A real watch only accepts HTTPS.

## Installing on the watch

Deploy the website and its database migration first, then either:

- **USB:** connect the watch and copy `bin/bragster.prg` to `GARMIN/Apps`. macOS
  can't open the watch by itself, so use an MTP app like OpenMTP, with Garmin
  Express closed.
- **Store:** run `./build.sh store` and upload `bin/bragster.iq` at
  https://apps.garmin.com/developer as a beta app, which only you can see.
  Install it from the Connect IQ app on the phone.
