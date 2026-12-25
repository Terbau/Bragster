import Toybox.Application;
import Toybox.Attention;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

//! The padel game being played: which match is on, its points so far, and the
//! scores that haven't been sent. All of it is kept on the watch, so nothing
//! is lost without a connection or when the app is closed.
class PadelGame {
    private const GAME_KEY = "padelGame";
    //! {"match" => id, "log" => "tbb"}
    private const POINTS_KEY = "padelPoints";
    private const QUEUE_KEY = "padelQueue";

    private const RETRY_MS = 20000;
    private const WAITING_MS = 15000;
    private const NOTICE_MS = 6000;

    private var _game as Dictionary? = null;
    private var _isLoaded as Boolean = false;
    //! Whether the match on the screen was picked in the menu
    private var _hasChosen as Boolean = false;
    private var _matchId as String? = null;
    //! Who won each point, "t" for the team at the top and "b" for the
    //! bottom, so they can be undone one by one
    private var _log as String = "";
    private var _queue as Array<Dictionary> = [] as Array<Dictionary>;
    private var _isSending as Boolean = false;
    private var _lastRequest as Number = 0;
    private var _notice as String? = null;
    private var _noticeAt as Number = 0;

    function initialize() {
        var game = Application.Storage.getValue(GAME_KEY);
        if (game instanceof Dictionary) {
            _game = game as Dictionary;
        }
        var queue = Application.Storage.getValue(QUEUE_KEY);
        if (queue instanceof Array) {
            _queue = queue as Array<Dictionary>;
        }
        var points = Application.Storage.getValue(POINTS_KEY);
        if (points instanceof Dictionary) {
            _matchId = points["match"] as String?;
            _log = points["log"] as String;
        }
        if (_matchId == null || findMatch(_matchId) == null) {
            showFirstMatch();
        }
    }

    // What to show

    function getGame() as Dictionary? {
        return _game;
    }

    //! False until the server has said whether there's a game
    function isLoaded() as Boolean {
        return _isLoaded;
    }

    function getMatches() as Array<Dictionary> {
        var game = _game;
        if (game != null && game["matches"] instanceof Array) {
            return game["matches"] as Array<Dictionary>;
        }
        return [] as Array<Dictionary>;
    }

    //! Whole rounds with every court, for entering only the final scores
    function getRounds() as Array<Dictionary> {
        var game = _game;
        if (game != null && game["rounds"] instanceof Array) {
            return game["rounds"] as Array<Dictionary>;
        }
        return [] as Array<Dictionary>;
    }

    function isFinished() as Boolean {
        var game = _game;
        return game != null && game["finished"] != null;
    }

    function getMatch() as Dictionary? {
        return findMatch(_matchId);
    }

    function getPointsPerMatch() as Number {
        var game = _game;
        return game == null ? 0 : game["points"] as Number;
    }

    function canScore() as Boolean {
        var game = _game;
        return game != null && game["canScore"] == true;
    }

    function countPoints(side as String) as Number {
        var count = 0;
        var log = _log.toCharArray();
        var wanted = side.toCharArray()[0];
        for (var i = 0; i < log.size(); i++) {
            if (log[i] == wanted) {
                count++;
            }
        }
        return count;
    }

    function hasPoints() as Boolean {
        return _log.length() > 0;
    }

    //! Whether every point of the match has been played
    function isComplete() as Boolean {
        return getMatch() != null && _log.length() >= getPointsPerMatch();
    }

    function getUnsentCount() as Number {
        return _queue.size();
    }

    //! Something that just happened, like a score that couldn't be saved
    function getNotice() as String? {
        return System.getTimer() - _noticeAt < NOTICE_MS ? _notice : null;
    }

    // Keeping score

    function addPoint(side as String) as Void {
        if (getMatch() == null || isComplete()) {
            return;
        }
        if (!canScore()) {
            say("Only for hosts");
            return;
        }
        _log += side;
        savePoints();
        buzz(isComplete() ? 400 : 60);
        WatchUi.requestUpdate();
    }

    function undo() as Void {
        if (_log.length() == 0) {
            return;
        }
        _log = _log.substring(0, _log.length() - 1) as String;
        savePoints();
        buzz(120);
        WatchUi.requestUpdate();
    }

    function reset() as Void {
        _log = "";
        savePoints();
        WatchUi.requestUpdate();
    }

    //! Goes on to the next match in the list, like when another is played first
    function showNextMatch() as Void {
        _hasChosen = true;
        var matches = getMatches();
        for (var i = 0; i < matches.size(); i++) {
            if (matches[i]["id"].equals(_matchId)) {
                showMatch(matches[(i + 1) % matches.size()]["id"] as String);
                return;
            }
        }
        showFirstMatch();
    }

    //! Saves the points counted, and goes on to the next match right away
    function saveCounted() as Void {
        if (isComplete()) {
            saveScore(getMatch() as Dictionary, countPoints("b"));
        }
    }

    //! `bottom` is what the team at the bottom got, the other gets the rest
    function saveScore(match as Dictionary, bottom as Number) as Void {
        if (canScore()) {
            Recorder.addLap();
            queueScore(match, bottom);
        }
    }

    //! The same when it wasn't counted here, or to correct a score. The scores of
    //! a round are entered together, so the round is the lap.
    function saveFinalScore(match as Dictionary, bottom as Number) as Void {
        var before = match["score"] as Array<Number>?;
        if (!canScore() || (before != null && before[1] == bottom)) {
            return;
        }
        queueScore(match, bottom);
        if (before != null) {
            say("Score changed");
            return;
        }
        var round = findRound(match["id"] as String);
        if (round != null && PadelRounds.isDone(round)) {
            Recorder.addLap();
        }
    }

    private function queueScore(match as Dictionary, bottom as Number) as Void {
        var game = _game as Dictionary;
        var id = match["id"] as String;
        var top = getPointsPerMatch() - bottom;
        var isTeam1 = match["bottomIsTeam1"] == true;
        var item = {
            "gameId" => game["id"],
            "matchId" => id,
            "team1Score" => isTeam1 ? bottom : top,
            "team2Score" => isTeam1 ? top : bottom
        } as Dictionary;
        var before = match["score"] as Array<Number>?;
        if (before != null) {
            // The server only changes it when it still has this score
            item["replaces"] = {
                "team1Score" => before[isTeam1 ? 1 : 0],
                "team2Score" => before[isTeam1 ? 0 : 1]
            };
        }
        _queue.add(item);
        saveQueue();
        // Shown right away, the server has the ratings later
        var round = findRound(id);
        if (round != null) {
            var courts = PadelRounds.matchesOf(round);
            for (var i = 0; i < courts.size(); i++) {
                if (id.equals(courts[i]["id"])) {
                    courts[i]["score"] = [top, bottom];
                    courts[i]["change"] = null;
                    courts[i]["skipped"] = false;
                }
            }
        }
        var next = findMatch(id);
        if (next != null) {
            getMatches().remove(next);
        }
        saveGame();
        if (id.equals(_matchId)) {
            _hasChosen = false;
            showFirstMatch();
        }
        sendNext();
        WatchUi.requestUpdate();
    }

    // The server

    //! Called every few seconds while the game is on the screen. `playingMs` is
    //! how often to look for changes while there are matches to play.
    function tick(playingMs as Number) as Void {
        var since = System.getTimer() - _lastRequest;
        if (_queue.size() > 0) {
            if (since > RETRY_MS) {
                sendNext();
            }
        } else if (since > (getMatch() == null ? WAITING_MS : playingMs)) {
            refresh();
        }
    }

    //! Gets the game again. Scores that are waiting go first, as the server
    //! doesn't know about them yet.
    function refresh() as Void {
        if (_queue.size() > 0) {
            sendNext();
            return;
        }
        if (_isSending || Api.getToken() == null) {
            return;
        }
        _isSending = true;
        _lastRequest = System.getTimer();
        Api.get("/api/watch/padel", Api.getToken(), method(:onGame));
    }

    function onGame(code as Number, data as Api.ResponseData) as Void {
        _isSending = false;
        if (code == 200) {
            setGame(data);
        } else {
            onFailed(code);
        }
        // A match can have been finished while waiting for the answer
        if (_queue.size() > 0) {
            sendNext();
        }
        WatchUi.requestUpdate();
    }

    private function sendNext() as Void {
        if (_isSending || _queue.size() == 0 || Api.getToken() == null) {
            return;
        }
        _isSending = true;
        _lastRequest = System.getTimer();
        Api.post("/api/watch/padel/score", _queue[0] as Dictionary<Object, Object>, Api.getToken(), method(:onScore));
    }

    function onScore(code as Number, data as Api.ResponseData) as Void {
        _isSending = false;
        // Only what the server says about the score counts. Without internet, the
        // phone can answer with a 404 of its own, and it's sent again later.
        var result = code == 200 && data instanceof Dictionary ? data["result"] : null;
        if (result == null) {
            onFailed(code);
            WatchUi.requestUpdate();
            return;
        }
        var isEdit = _queue[0]["replaces"] != null;
        _queue = _queue.slice(1, null) as Array<Dictionary>;
        saveQueue();
        if (result.equals("scored")) {
            say(isEdit ? "Already edited" : "Already scored");
        } else if (!result.equals("saved")) {
            say("Score wasn't saved");
        }
        if (_queue.size() > 0) {
            sendNext();
        } else {
            setGame(data);
        }
        WatchUi.requestUpdate();
    }

    private function onFailed(code as Number) as Void {
        if (code == 401) {
            // Scores that are waiting are kept, and sent once it's linked again
            Nav.showCode();
            return;
        }
        say(Api.errorText(code));
    }

    private function setGame(data as Api.ResponseData) as Void {
        // The answer is from before the scores that are waiting
        if (!(data instanceof Dictionary) || _queue.size() > 0) {
            return;
        }
        var game = data["game"];
        _isLoaded = true;
        _game = game instanceof Dictionary ? game as Dictionary : null;
        saveGame();
        if (getMatch() == null) {
            if (hasPoints()) {
                say("Match was changed");
            }
            _hasChosen = false;
            showFirstMatch();
        } else if (!hasPoints() && !_hasChosen) {
            // The server knows better which is next, like when you rest first
            showFirstMatch();
        }
    }

    // Kept on the watch

    private function findMatch(id as String?) as Dictionary? {
        var matches = getMatches();
        for (var i = 0; i < matches.size(); i++) {
            if (id != null && id.equals(matches[i]["id"])) {
                return matches[i];
            }
        }
        return null;
    }

    //! The score to correct when points are counted: your own in the last round
    //! with a score, or another one in it. Null when there's none.
    function getLastScored() as Dictionary? {
        var rounds = getRounds();
        for (var i = rounds.size() - 1; i >= 0; i--) {
            var found = null;
            var matches = PadelRounds.matchesOf(rounds[i]);
            for (var j = 0; j < matches.size(); j++) {
                if (matches[j]["score"] != null && (found == null || matches[j]["mine"] == true)) {
                    found = matches[j];
                }
            }
            if (found != null) {
                return found;
            }
        }
        return null;
    }

    private function findRound(matchId as String) as Dictionary? {
        var rounds = getRounds();
        for (var i = 0; i < rounds.size(); i++) {
            var matches = PadelRounds.matchesOf(rounds[i]);
            for (var j = 0; j < matches.size(); j++) {
                if (matchId.equals(matches[j]["id"])) {
                    return rounds[i];
                }
            }
        }
        return null;
    }

    private function showFirstMatch() as Void {
        var matches = getMatches();
        showMatch(matches.size() > 0 ? matches[0]["id"] as String : null);
    }

    private function showMatch(id as String?) as Void {
        _matchId = id;
        _log = "";
        savePoints();
        WatchUi.requestUpdate();
    }

    private function savePoints() as Void {
        if (_matchId == null) {
            Application.Storage.deleteValue(POINTS_KEY);
        } else {
            var points = {"match" => _matchId, "log" => _log};
            Application.Storage.setValue(POINTS_KEY, points as Application.Storage.ValueType);
        }
    }

    private function saveGame() as Void {
        var game = _game;
        if (game == null) {
            Application.Storage.deleteValue(GAME_KEY);
        } else {
            Application.Storage.setValue(GAME_KEY, game as Application.Storage.ValueType);
        }
    }

    private function saveQueue() as Void {
        Application.Storage.setValue(QUEUE_KEY, _queue as Application.Storage.ValueType);
    }

    function say(text as String) as Void {
        _notice = text;
        _noticeAt = System.getTimer();
        WatchUi.requestUpdate();
    }

    private function buzz(duration as Number) as Void {
        if (Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(75, duration)]);
        }
    }
}
