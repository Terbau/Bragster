import Toybox.Application;
import Toybox.Lang;
import Toybox.Position;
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
    padel.saveScore(1);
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
    padel.saveScore(1);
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
    var sorted = Stops.nearestFirst(stops, here);
    Test.assertEqual(sorted[0]["name"], "Near");
    Test.assertEqual(sorted[1]["name"], "Far");
    Test.assertEqual(Stops.nearestFirst(stops, null)[0]["name"], "Far");
    Test.assertEqual(Stops.upcoming(sorted[0]).size(), 1);
    Test.assertEqual(Stops.whenText(now + 250), "4 min");
    Test.assertEqual(Stops.whenText(now + 30), "now");
    Test.assertEqual(Stops.whenText(now + 7200).length(), 5);
    return true;
}
