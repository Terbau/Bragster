import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

//! What's on the screen when only the final scores are entered: a round with
//! all its courts, and the court that's picked. Once every court has a score,
//! the result stays for a moment before the next round is shown.
class PadelRounds {
    //! How long the result of a round is shown before going on
    private const RESULT_MS = 6000;
    //! How long to wait for the ratings, which come from the server
    private const RATING_MS = 8000;

    private var _padel as PadelGame;
    private var _roundId as String? = null;
    private var _selected as Number = 0;
    //! Whether the final result is shown, after the last round
    private var _isOver as Boolean = false;
    private var _wasPlaying as Boolean = false;
    //! When the round was done. Null while it's played, or when it was already
    //! done, as it then stays until you leave it.
    private var _doneAt as Number? = null;
    //! When there was last something new to read in the result
    private var _readAt as Number = 0;

    function initialize(padel as PadelGame) {
        _padel = padel;
        showCurrent();
    }

    //! Null when there's no round to show
    function getRound() as Dictionary? {
        var index = indexOfRound();
        return index < 0 || _isOver ? null : _padel.getRounds()[index];
    }

    function getSelected() as Number {
        return _selected;
    }

    //! The round being played, null when all of them are done
    function getCurrent() as Dictionary? {
        var rounds = _padel.getRounds();
        for (var i = 0; i < rounds.size(); i++) {
            if (!isDone(rounds[i])) {
                return rounds[i];
            }
        }
        return null;
    }

    //! Follows the game, and goes on when it's time. Called all the time.
    function update(now as Number) as Void {
        if (_isOver || indexOfRound() < 0) {
            if (indexOfRound() < 0 || getCurrent() != null) {
                showCurrent();
            }
            return;
        }
        var round = getRound() as Dictionary;
        if (!isDone(round)) {
            _wasPlaying = true;
            _doneAt = null;
            return;
        }
        if (_wasPlaying) {
            _wasPlaying = false;
            _doneAt = now;
            _readAt = now;
        }
        var doneAt = _doneAt;
        if (doneAt == null) {
            return;
        }
        if (lacksRatings(round) && now - doneAt < RATING_MS) {
            _readAt = now;
        } else if (now - _readAt >= RESULT_MS && (getCurrent() != null || _padel.isFinished())) {
            showCurrent();
        }
    }

    //! To the round being played, at your own court. After the last round, it's
    //! the final result.
    function showCurrent() as Void {
        var rounds = _padel.getRounds();
        var current = getCurrent();
        _isOver = current == null && _padel.isFinished();
        if (current != null) {
            show(current, pickCourt(current));
        } else if (rounds.size() > 0) {
            show(rounds[rounds.size() - 1], 0);
        } else {
            _roundId = null;
        }
    }

    //! To the next court, or the one before. Past the last one is the next round.
    function move(by as Number) as Void {
        var rounds = _padel.getRounds();
        var index = indexOfRound();
        if (index < 0) {
            return;
        }
        if (_isOver) {
            if (by < 0) {
                _isOver = false;
                show(rounds[index], matchesOf(rounds[index]).size() - 1);
            }
            return;
        }
        var selected = _selected + by;
        if (selected >= 0 && selected < matchesOf(rounds[index]).size()) {
            select(selected);
        } else if (by < 0 && index > 0) {
            show(rounds[index - 1], matchesOf(rounds[index - 1]).size() - 1);
        } else if (by > 0 && index < rounds.size() - 1) {
            show(rounds[index + 1], 0);
        } else if (by > 0 && _padel.isFinished()) {
            _isOver = true;
        }
        WatchUi.requestUpdate();
    }

    function select(index as Number) as Void {
        _selected = index;
        _readAt = System.getTimer();
        WatchUi.requestUpdate();
    }

    function getMatch() as Dictionary? {
        var round = getRound();
        if (round == null) {
            return null;
        }
        var matches = matchesOf(round);
        return _selected < matches.size() ? matches[_selected] : null;
    }

    //! Saves the score of a court, and goes on to the next one without a score.
    //! After a correction in a round that was done, its result is shown for a
    //! while like the first time.
    function save(match as Dictionary, bottom as Number) as Void {
        _padel.saveFinalScore(match, bottom);
        var round = getRound();
        if (round != null) {
            if (isDone(round)) {
                _wasPlaying = true;
            } else {
                _selected = pickCourt(round);
            }
        }
        update(System.getTimer());
    }

    //! Keeps the result on the screen a while more, like after another view
    function linger() as Void {
        _readAt = System.getTimer();
    }

    static function matchesOf(round as Dictionary) as Array<Dictionary> {
        return round["matches"] as Array<Dictionary>;
    }

    static function isMatchDone(match as Dictionary) as Boolean {
        return match["score"] != null || match["skipped"] == true;
    }

    static function isDone(round as Dictionary) as Boolean {
        var matches = matchesOf(round);
        for (var i = 0; i < matches.size(); i++) {
            if (!isMatchDone(matches[i])) {
                return false;
            }
        }
        return true;
    }

    private function show(round as Dictionary, selected as Number) as Void {
        _roundId = round["id"] as String;
        _selected = selected;
        _wasPlaying = !isDone(round);
        _readAt = System.getTimer();
        // The last round so far, so it goes on as soon as there's another
        _doneAt = getCurrent() == null && !_padel.isFinished() ? _readAt : null;
        WatchUi.requestUpdate();
    }

    //! Your own court if it has no score yet, otherwise the first without one
    private function pickCourt(round as Dictionary) as Number {
        var matches = matchesOf(round);
        var first = -1;
        for (var i = 0; i < matches.size(); i++) {
            if (!isMatchDone(matches[i])) {
                if (matches[i]["mine"] == true) {
                    return i;
                }
                if (first < 0) {
                    first = i;
                }
            }
        }
        return first < 0 ? 0 : first;
    }

    //! Whether the score is in, but not yet what it did to the ratings
    private function lacksRatings(round as Dictionary) as Boolean {
        var matches = matchesOf(round);
        for (var i = 0; i < matches.size(); i++) {
            var match = matches[i];
            if (match["score"] != null && match["rating"] != null && match["change"] == null) {
                return true;
            }
        }
        return false;
    }

    private function indexOfRound() as Number {
        var rounds = _padel.getRounds();
        for (var i = 0; i < rounds.size(); i++) {
            if (rounds[i]["id"].equals(_roundId)) {
                return i;
            }
        }
        return -1;
    }
}
