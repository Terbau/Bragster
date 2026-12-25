import Toybox.Application;
import Toybox.Lang;
import Toybox.Position;
import Toybox.System;
import Toybox.Test;
import Toybox.Time;

//! Run in the simulator, see the README. Left out of normal builds.
(:test)
module Tests {
    function match(id as String, bottomIsTeam1 as Boolean) as Dictionary {
        return {
            "id" => id,
            "round" => "Round 1/3",
            "court" => "Court 1",
            "mine" => true,
            "top" => ["Ann", "Bo"],
            "bottom" => ["Cy", "Di"],
            "bottomIsTeam1" => bottomIsTeam1
        };
    }

    //! A game as if it was fetched earlier. Without a token, nothing is sent.
    function open(canScore as Boolean) as PadelGame {
        Application.Storage.clearValues();
        var game = {
            "id" => "game",
            "points" => 4,
            "canScore" => canScore,
            "sittingOut" => false,
            "matches" => [match("m1", true), match("m2", false)],
            "finished" => null
        };
        Application.Storage.setValue("padelGame", game as Application.Storage.ValueType);
        return new PadelGame();
    }

    function play(padel as PadelGame, points as String) as Void {
        for (var i = 0; i < points.length(); i++) {
            padel.addPoint(points.substring(i, i + 1) as String);
        }
    }

    function court(id as String, bottomIsTeam1 as Boolean, isMine as Boolean, score as Array<Number>?, change as Array<Number>?) as Dictionary {
        var court = match(id, bottomIsTeam1);
        court["mine"] = isMine;
        court["score"] = score;
        court["skipped"] = false;
        court["rating"] = [1010, 990];
        court["change"] = change;
        return court;
    }

    function round(id as String, courts as Array<Dictionary>) as Dictionary {
        return {"id" => id, "name" => id, "rests" => [], "matches" => courts};
    }

    //! Two courts in each round, and you're at the second one
    function openRounds() as PadelGame {
        var padel = open(true);
        padel.onGame(200, {"game" => gameWith([
            round("r1", [court("a", true, false, null, null), court("b", false, true, null, null)]),
            round("r2", [court("c", true, false, null, null), court("d", true, true, null, null)])
        ], null)} as Dictionary);
        return padel;
    }

    function gameWith(rounds as Array<Dictionary>, finished as Dictionary?) as Dictionary {
        return {
            "id" => "game",
            "points" => 16,
            "canScore" => true,
            "matches" => [],
            "rounds" => rounds,
            "finished" => finished
        } as Dictionary;
    }

    function queue() as Array<Dictionary> {
        return Application.Storage.getValue("padelQueue") as Array<Dictionary>;
    }
}

(:test)
function countsAndUndoes(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    Tests.play(padel, "tbb");
    Test.assertEqual(padel.countPoints("b"), 2);
    Test.assert(!padel.isComplete());
    padel.undo();
    Test.assertEqual(padel.countPoints("b"), 1);
    // The match is over at 4 points, so a fifth isn't counted
    Tests.play(padel, "bbb");
    Test.assert(padel.isComplete());
    Test.assertEqual(padel.countPoints("b") + padel.countPoints("t"), 4);
    return true;
}

(:test)
function savesTheScoreTheRightWay(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    Tests.play(padel, "tbbb");
    padel.saveCounted();
    // Goes on to the next match, where the bottom team is team 2
    Test.assertEqual(padel.getMatch()["id"], "m2");
    Test.assert(!padel.hasPoints());
    Tests.play(padel, "tbbb");
    padel.saveCounted();
    var queue = Tests.queue();
    Test.assertEqual(queue.size(), 2);
    Test.assertEqual(queue[0]["team1Score"], 3);
    Test.assertEqual(queue[0]["team2Score"], 1);
    Test.assertEqual(queue[1]["team1Score"], 1);
    Test.assertEqual(queue[1]["team2Score"], 3);
    Test.assert(padel.getMatch() == null);
    return true;
}

(:test)
function survivesBeingClosed(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    padel.saveScore(padel.getMatch() as Dictionary, 1);
    Tests.play(padel, "tb");
    var again = new PadelGame();
    Test.assertEqual(again.getMatch()["id"], "m2");
    Test.assertEqual(again.countPoints("t"), 1);
    Test.assertEqual(again.getUnsentCount(), 1);
    return true;
}

(:test)
function keepsUnsentScores(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    padel.saveScore(padel.getMatch() as Dictionary, 1);
    // No phone, no internet, a server error, and something else's page
    padel.onScore(-104, null);
    padel.onScore(404, null);
    padel.onScore(500, {"error" => "Something went wrong"} as Dictionary);
    padel.onScore(200, {} as Dictionary);
    Test.assertEqual(padel.getUnsentCount(), 1);
    padel.onScore(200, {"result" => "scored", "game" => null} as Dictionary);
    Test.assertEqual(padel.getUnsentCount(), 0);
    Test.assertEqual(padel.getNotice(), "Already scored");
    return true;
}

(:test)
function followsTheServer(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    var game = {
        "id" => "game",
        "points" => 4,
        "canScore" => true,
        "matches" => [Tests.match("m3", true), Tests.match("m1", true)],
        "finished" => null
    } as Dictionary;
    // Not in the middle of a match
    Tests.play(padel, "b");
    padel.onGame(200, {"game" => game} as Dictionary);
    Test.assertEqual(padel.getMatch()["id"], "m1");
    padel.undo();
    padel.onGame(200, {"game" => game} as Dictionary);
    Test.assertEqual(padel.getMatch()["id"], "m3");
    padel.onGame(200, {"game" => null} as Dictionary);
    Test.assert(padel.getGame() == null && padel.getMatch() == null);
    return true;
}

(:test)
function onlyHostsKeepScore(logger as Test.Logger) as Boolean {
    var padel = Tests.open(false);
    Tests.play(padel, "b");
    Test.assert(!padel.hasPoints());
    return true;
}

(:test)
function sortsAndFormatsStops(logger as Test.Logger) as Boolean {
    var now = Time.now().value();
    var stops = [
        {"name" => "Far", "lat" => 63.40, "lon" => 10.40, "departures" => []},
        {"name" => "Unknown", "lat" => null, "lon" => null, "departures" => []},
        {"name" => "Near", "lat" => 63.43, "lon" => 10.39, "departures" => [
            {"at" => now - 60}, {"at" => now + 250}
        ]}
    ] as Stops.StopList;
    var here = new Position.Location({:latitude => 63.431, :longitude => 10.392, :format => :degrees});
    var sorted = Stops.byDistance(stops, here);
    Test.assertEqual(sorted[0]["name"], "Near");
    Test.assertEqual(sorted[1]["name"], "Far");
    Test.assertEqual(sorted[2]["name"], "Unknown");
    Test.assertEqual(Stops.byDistance(stops, null)[0]["name"], "Far");
    var metres = Stops.metres(here, Stops.place(sorted[0]) as Position.Location);
    Test.assert(metres > 140 && metres < 160);
    Test.assertEqual(Stops.upcoming(sorted[0]).size(), 1);
    Test.assertEqual(Stops.whenText(now + 250), "4 min");
    Test.assertEqual(Stops.whenText(now + 30), "now");
    Test.assertEqual(Stops.whenText(now + 7200).length(), 5);
    return true;
}

(:test)
function fetchesTheStopAndTheNext(logger as Test.Logger) as Boolean {
    Application.Storage.clearValues();
    var stops = new BusStops();
    var list = [
        {"id" => "a", "name" => "A", "lat" => 63.43, "lon" => 10.39},
        {"id" => "b", "name" => "B", "lat" => 63.44, "lon" => 10.39},
        {"id" => "c", "name" => "C", "lat" => 63.45, "lon" => 10.39}
    ];
    stops.onNearby(200, {"stops" => list} as Dictionary);
    var ids = stops.idsToFetch();
    Test.assertEqual(ids.size(), 2);
    Test.assertEqual(ids[0], "a");
    Test.assertEqual(ids[1], "b");
    stops.onDepartures(200, {"stops" => [
        {"id" => "a", "departures" => []}, {"id" => "b", "departures" => []}
    ]} as Dictionary);
    Test.assertEqual(stops.idsToFetch().size(), 0);
    // B is there already when going on to it, and C is fetched meanwhile
    stops.switchTab();
    stops.move(1);
    Test.assertEqual(stops.getStop()["id"], "b");
    Test.assert(stops.getStop()["departures"] != null);
    Test.assertEqual(stops.idsToFetch().size(), 1);
    Test.assertEqual(stops.idsToFetch()[0], "c");
    return true;
}

(:test)
function keepsTheStopYouWentOnTo(logger as Test.Logger) as Boolean {
    Application.Storage.clearValues();
    var list = [
        {"name" => "South", "lat" => 63.40, "lon" => 10.39, "departures" => []},
        {"name" => "Middle", "lat" => 63.42, "lon" => 10.39, "departures" => []},
        {"name" => "North", "lat" => 63.44, "lon" => 10.39, "departures" => []}
    ];
    var stops = new BusStops();
    stops.setLocation(new Position.Location({:latitude => 63.441, :longitude => 10.39, :format => :degrees}));
    stops.onPinned(200, {"stops" => list} as Dictionary);
    Test.assertEqual(stops.getStop()["name"], "North");
    Test.assertEqual(stops.getDistance(), "110 m");
    // Following you as long as the nearest is shown
    var south = new Position.Location({:latitude => 63.401, :longitude => 10.39, :format => :degrees});
    stops.setLocation(south);
    Test.assertEqual(stops.getStop()["name"], "South");
    stops.move(1);
    Test.assertEqual(stops.getStop()["name"], "Middle");
    stops.setLocation(new Position.Location({:latitude => 63.441, :longitude => 10.39, :format => :degrees}));
    stops.onPinned(200, {"stops" => list} as Dictionary);
    Test.assertEqual(stops.getStop()["name"], "Middle");
    return true;
}

(:test)
function entersEveryCourtAndGoesOn(logger as Test.Logger) as Boolean {
    var padel = Tests.openRounds();
    var rounds = new PadelRounds(padel);
    // Your own court first, then the other one
    Test.assertEqual(rounds.getMatch()["id"], "b");
    rounds.save(rounds.getMatch() as Dictionary, 10);
    Test.assertEqual(rounds.getMatch()["id"], "a");
    Test.assertEqual(rounds.getRound()["id"], "r1");
    rounds.save(rounds.getMatch() as Dictionary, 9);
    var queue = Tests.queue();
    Test.assertEqual(queue.size(), 2);
    // At b, team 2 is at the bottom
    Test.assertEqual(queue[0]["team1Score"], 6);
    Test.assertEqual(queue[0]["team2Score"], 10);
    Test.assertEqual(queue[1]["team1Score"], 9);

    // The result waits for the ratings, and is then shown for a while
    var now = System.getTimer();
    rounds.update(now + 7000);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    padel.onScore(200, {"result" => "saved", "game" => null} as Dictionary);
    padel.onScore(200, {"result" => "saved", "game" => Tests.gameWith([
        Tests.round("r1", [Tests.court("a", true, false, [7, 9], [-3, 3]), Tests.court("b", false, true, [6, 10], [-8, 8])]),
        Tests.round("r2", [Tests.court("c", true, false, null, null), Tests.court("d", true, true, null, null)])
    ], null)} as Dictionary);
    rounds.update(now + 7500);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    rounds.update(now + 13500);
    Test.assertEqual(rounds.getRound()["id"], "r2");
    Test.assertEqual(rounds.getMatch()["id"], "d");
    return true;
}

(:test)
function goesOnWithoutAConnection(logger as Test.Logger) as Boolean {
    var padel = Tests.openRounds();
    var rounds = new PadelRounds(padel);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    var now = System.getTimer();
    rounds.update(now + 7900);
    rounds.update(now + 14000);
    Test.assertEqual(rounds.getRound()["id"], "r2");
    // And it's all there after the app was closed
    var again = new PadelRounds(new PadelGame());
    Test.assertEqual(again.getRound()["id"], "r2");
    again.move(-1);
    again.move(-1);
    Test.assertEqual(again.getRound()["id"], "r1");
    Test.assertEqual((again.getMatch()["score"] as Array<Number>)[1], 10);
    return true;
}

(:test)
function staysAtARoundYouLookBackAt(logger as Test.Logger) as Boolean {
    var padel = Tests.openRounds();
    var rounds = new PadelRounds(padel);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    rounds.showCurrent();
    Test.assertEqual(rounds.getMatch()["id"], "d");
    rounds.move(-1);
    rounds.move(-1);
    Test.assertEqual(rounds.getMatch()["id"], "b");
    rounds.update(System.getTimer() + 100000);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    rounds.move(1);
    Test.assertEqual(rounds.getMatch()["id"], "c");
    return true;
}

(:test)
function waitsForTheMexicanoDraw(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    var played = Tests.round("r1", [Tests.court("a", true, true, null, null)]);
    padel.onGame(200, {"game" => Tests.gameWith([played], null)} as Dictionary);
    var rounds = new PadelRounds(padel);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    var now = System.getTimer();
    // The next round isn't known before the server has the score
    rounds.update(now + 7900);
    rounds.update(now + 60000);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    played = Tests.round("r1", [Tests.court("a", true, true, [6, 10], [-8, 8])]);
    var next = Tests.round("r2", [Tests.court("b", true, true, null, null)]);
    padel.onScore(200, {"result" => "saved", "game" => Tests.gameWith([played, next], null)} as Dictionary);
    rounds.update(now + 61000);
    Test.assertEqual(rounds.getRound()["id"], "r2");
    return true;
}

(:test)
function endsWithTheFinalResult(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    padel.onGame(200, {"game" => Tests.gameWith([Tests.round("r1", [Tests.court("a", true, true, null, null)])], null)} as Dictionary);
    var rounds = new PadelRounds(padel);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    var now = System.getTimer();
    var last = Tests.round("r1", [Tests.court("a", true, true, [6, 10], [-8, 8])]);
    padel.onScore(200, {"result" => "saved", "game" => Tests.gameWith([last], {"winner" => "Cy"} as Dictionary)} as Dictionary);
    rounds.update(now + 1000);
    Test.assert(rounds.getRound() != null);
    rounds.update(now + 7100);
    Test.assert(rounds.getRound() == null);
    // Back to the ratings of the last round, for as long as you like
    rounds.move(-1);
    rounds.update(now + 90000);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    // Someone adds more rounds
    rounds.move(1);
    padel.onGame(200, {"game" => Tests.gameWith([Tests.round("r9", [Tests.court("z", true, true, null, null)])], null)} as Dictionary);
    rounds.update(now + 91000);
    Test.assertEqual(rounds.getRound()["id"], "r9");
    return true;
}

(:test)
function editsAScoreThatWasSaved(logger as Test.Logger) as Boolean {
    var padel = Tests.openRounds();
    var rounds = new PadelRounds(padel);
    rounds.save(rounds.getMatch() as Dictionary, 10);
    rounds.save(rounds.getMatch() as Dictionary, 9);
    rounds.showCurrent();
    rounds.move(-1);
    rounds.move(-1);
    Test.assertEqual(rounds.getMatch()["id"], "b");
    // The same score again isn't a change
    rounds.save(rounds.getMatch() as Dictionary, 10);
    Test.assertEqual(Tests.queue().size(), 2);
    rounds.save(rounds.getMatch() as Dictionary, 12);
    rounds.save(rounds.getMatch() as Dictionary, 13);
    var queue = Tests.queue();
    Test.assertEqual(queue.size(), 4);
    // At b, team 2 is at the bottom
    Test.assert(queue[0]["replaces"] == null);
    Test.assertEqual(queue[2]["team2Score"], 12);
    Test.assertEqual((queue[2]["replaces"] as Dictionary)["team1Score"], 6);
    Test.assertEqual((queue[2]["replaces"] as Dictionary)["team2Score"], 10);
    Test.assertEqual((queue[3]["replaces"] as Dictionary)["team2Score"], 12);
    Test.assertEqual(padel.getNotice(), "Score changed");
    // It goes on by itself again, once the change has been seen
    var now = System.getTimer();
    rounds.update(now + 1000);
    Test.assertEqual(rounds.getRound()["id"], "r1");
    rounds.update(now + 20000);
    Test.assertEqual(rounds.getRound()["id"], "r2");
    return true;
}

(:test)
function tellsWhenAnEditCameTooLate(logger as Test.Logger) as Boolean {
    var padel = Tests.openRounds();
    var rounds = new PadelRounds(padel);
    var match = rounds.getMatch() as Dictionary;
    rounds.save(match, 10);
    Test.assertEqual(padel.getLastScored()["id"], "b");
    padel.saveFinalScore(padel.getLastScored() as Dictionary, 11);
    padel.onScore(200, {"result" => "saved", "game" => null} as Dictionary);
    var court = Tests.court("b", false, true, [3, 13], [-9, 9]);
    padel.onScore(200, {"result" => "scored", "game" => Tests.gameWith([Tests.round("r1", [court])], null)} as Dictionary);
    Test.assertEqual(padel.getNotice(), "Already edited");
    Test.assertEqual((padel.getLastScored()["score"] as Array<Number>)[1], 13);
    return true;
}

(:test)
function keepsTheBiggestGame(logger as Test.Logger) as Boolean {
    var padel = Tests.open(true);
    var name = "Abcdefghijklmnopqrstuvwxyzabcd";
    var rounds = [] as Array<Dictionary>;
    var id = "7f50d5e0-6754-4309-a91d-7a468c73f3";
    for (var i = 0; i < 3; i++) {
        var courts = [] as Array<Dictionary>;
        for (var j = 0; j < 6; j++) {
            var court = Tests.court(id + i + j, true, false, null, null);
            court["top"] = [name, name];
            court["bottom"] = [name, name];
            court["court"] = "Abcdefghijklmnopqrst";
            courts.add(court);
        }
        rounds.add(Tests.round(id + i, courts));
    }
    var game = Tests.gameWith(rounds, null);
    game["matches"] = (rounds[0]["matches"] as Array<Dictionary>).addAll((rounds[1]["matches"] as Array<Dictionary>).slice(0, 2));
    padel.onGame(200, {"game" => game} as Dictionary);
    Test.assertEqual(new PadelGame().getRounds().size(), 3);
    return true;
}

(:test)
function countsDownATrip(logger as Test.Logger) as Boolean {
    Application.Storage.clearValues();
    var now = Time.now().value();
    var trip = {"step" => "wait", "headline" => "Hallset", "at" => now, "progressStart" => now - 30, "progressEnd" => now + 90};
    Test.assertEqual(Trip.receive({"stops" => [], "trip" => trip} as Dictionary)["headline"], "Hallset");
    Test.assertEqual(Trip.cached()["headline"], "Hallset");
    Test.assertEqual(Trip.countdownText(now - 5), "0:00");
    var text = Trip.countdownText(now + 125);
    Test.assert(text.equals("2:05") || text.equals("2:04"));
    Test.assertEqual(Trip.countdownText(now + 3730).length(), 7);
    Test.assertEqual(Trip.minutesText(now + 30), "<1 min");
    Test.assertEqual(Trip.minutesText(now + 3910), "1 h 5 min");
    var part = Trip.progress(trip as Dictionary) as Float;
    Test.assert(part > 0.24 && part < 0.28);
    // One from a while ago can be over
    trip["at"] = now - 700;
    Trip.receive({"trip" => trip} as Dictionary);
    Test.assert(Trip.cached() == null);
    trip["at"] = now;
    Trip.receive({"trip" => trip} as Dictionary);
    Test.assert(Trip.receive({"trip" => null} as Dictionary) == null);
    Test.assert(Trip.cached() == null);
    return true;
}
