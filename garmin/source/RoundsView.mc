import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! A round with who meets on each court, and the scores and ratings once
//! they're played. Two courts fit at a time.
class RoundsView extends WatchUi.View {
    private const TICK_MS = 1000;
    //! Others can enter the scores of their courts too
    private const REFRESH_MS = 30000;
    private const COURTS = 2;
    //! Where the courts are, in percent of the height
    private const TOP = 17;
    private const COURT_HEIGHT = 33;
    //! The edges of the text, in percent of the width
    private const LEFT = 13;
    private const RIGHT = 87;
    private const ON_LEFT = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
    private const ON_RIGHT = Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER;

    private var _padel as PadelGame;
    private var _rounds as PadelRounds;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(padel as PadelGame, rounds as PadelRounds) {
        View.initialize();
        _padel = padel;
        _rounds = rounds;
    }

    function onShow() as Void {
        _timer.start(method(:onTick), TICK_MS, true);
        Pulse.start();
        if (!_padel.isLoaded()) {
            _padel.refresh();
        }
    }

    function onHide() as Void {
        _timer.stop();
        Pulse.stop();
    }

    function onTick() as Void {
        _padel.tick(REFRESH_MS);
        WatchUi.requestUpdate();
    }

    //! The index of the court at `y` on the screen, or -1
    function courtAt(y as Number) as Number {
        var round = _rounds.getRound();
        if (round == null) {
            return -1;
        }
        var count = PadelRounds.matchesOf(round).size();
        if (count == 1) {
            return 0;
        }
        var row = (y * 100 / System.getDeviceSettings().screenHeight - TOP);
        if (row < 0 || row >= COURTS * COURT_HEIGHT) {
            return -1;
        }
        return firstCourt(count) + row / COURT_HEIGHT;
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        _rounds.update(System.getTimer());
        var round = _rounds.getRound();
        if (round == null) {
            PadelDraw.noMatch(dc, _padel);
        } else {
            drawRound(dc, round);
        }
        PadelDraw.status(dc);
    }

    private function drawRound(dc as Dc, round as Dictionary) as Void {
        var width = dc.getWidth();
        var height = dc.getHeight();
        var matches = PadelRounds.matchesOf(round);
        PadelDraw.header(dc, _padel, Stops.text(round["name"]));

        if (matches.size() == 1) {
            drawCourt(dc, matches[0], height * 16 / 100, height * 68 / 100, true, false);
        } else {
            var first = firstCourt(matches.size());
            for (var i = first; i < matches.size() && i < first + COURTS; i++) {
                var y = height * (TOP + (i - first) * COURT_HEIGHT) / 100;
                drawCourt(dc, matches[i], y, height * COURT_HEIGHT / 100, false, i == _rounds.getSelected());
            }
        }
        if (matches.size() > COURTS) {
            drawDots(dc, matches.size());
        }

        var footer = "";
        var unsent = _padel.getUnsentCount();
        var rests = round["rests"] as Array<String>;
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        if (unsent > 0) {
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            footer = unsent + " unsent";
        } else if (_rounds.getCurrent() == null && !_padel.isFinished()) {
            footer = "Next round soon";
        } else if (rests.size() > 0) {
            footer = "Rests: ";
            for (var i = 0; i < rests.size(); i++) {
                footer += (i > 0 ? ", " : "") + rests[i];
            }
        }
        Draw.line(dc, width / 2, height * 88 / 100, Graphics.FONT_XTINY, footer, width * 54 / 100, Draw.CENTERED);
    }

    //! The court's name over the two teams. The only court gets the whole
    //! screen, with room for each name on its own line.
    private function drawCourt(dc as Dc, match as Dictionary, top as Number, height as Number, isOnly as Boolean, isSelected as Boolean) as Void {
        var width = dc.getWidth();
        if (isSelected) {
            dc.setColor(0x2A2A2A, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(width * 9 / 100, top + 2, width * 82 / 100, height - 4, 16);
        }
        var y = top + height * (isOnly ? 12 : 19) / 100;
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width * LEFT / 100, y, Graphics.FONT_XTINY, Stops.text(match["court"]), width * 45 / 100, ON_LEFT);
        var label = match["skipped"] == true ? "Not played" : (match["rating"] != null ? "ELO" : "");
        dc.drawText(width * RIGHT / 100, y, Graphics.FONT_XTINY, label, ON_RIGHT);
        drawTeam(dc, match, 0, top + height * (isOnly ? 37 : 49) / 100, isOnly);
        drawTeam(dc, match, 1, top + height * (isOnly ? 76 : 80) / 100, isOnly);
    }

    //! `index` is 0 for the team at the top, and 1 for the bottom. On the right
    //! is its rating before the match, and then its score and how much the
    //! rating changed.
    private function drawTeam(dc as Dc, match as Dictionary, index as Number, y as Number, isOnly as Boolean) as Void {
        var font = isOnly ? Graphics.FONT_SMALL : Graphics.FONT_XTINY;
        var width = dc.getWidth();
        var left = width * LEFT / 100;
        var edge = width * RIGHT / 100;
        var gap = width * 4 / 100;
        var rating = match["rating"] as Array<Number>?;
        var change = match["change"] as Array<Number>?;
        var score = match["score"] as Array<Number>?;
        if (rating != null) {
            if (change != null) {
                dc.setColor(changeColor(change[index]), Graphics.COLOR_TRANSPARENT);
                dc.drawText(edge, y, font, signed(change[index]), ON_RIGHT);
            } else if (score == null) {
                dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
                dc.drawText(edge, y, font, rating[index].toString(), ON_RIGHT);
            }
            // The same place for the score before and after the rating is there
            edge -= dc.getTextWidthInPixels(score == null ? "1000" : "+00", font) + gap;
        }
        dc.setColor(match["mine"] == true && index == 1 ? Graphics.COLOR_GREEN : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        if (score != null) {
            dc.drawText(edge, y, font, score[index].toString(), ON_RIGHT);
            edge -= dc.getTextWidthInPixels("00", font) + gap;
        }
        var team = match[index == 0 ? "top" : "bottom"] as Array<String>;
        if (isOnly && team.size() == 2) {
            var half = dc.getFontHeight(font) * 45 / 100;
            dc.drawText(left, y - half, font, PadelDraw.names(dc, [team[0]], font, edge - left), ON_LEFT);
            dc.drawText(left, y + half, font, PadelDraw.names(dc, [team[1]], font, edge - left), ON_LEFT);
        } else {
            dc.drawText(left, y, font, PadelDraw.names(dc, team, font, edge - left), ON_LEFT);
        }
    }

    //! Which court you're at, when they don't fit
    private function drawDots(dc as Dc, count as Number) as Void {
        var gap = dc.getHeight() * 5 / 100;
        var y = dc.getHeight() / 2 - gap * (count - 1) / 2;
        for (var i = 0; i < count; i++) {
            dc.setColor(i == _rounds.getSelected() ? Graphics.COLOR_WHITE : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(dc.getWidth() * 96 / 100, y + i * gap, 4);
        }
    }

    //! The first court on the screen, so the picked one is always seen
    private function firstCourt(count as Number) as Number {
        var first = _rounds.getSelected() - COURTS + 1;
        return first < 0 || count <= COURTS ? 0 : first;
    }

    private function signed(change as Number) as String {
        return (change > 0 ? "+" : "") + change;
    }

    private function changeColor(change as Number) as Number {
        if (change == 0) {
            return Graphics.COLOR_LT_GRAY;
        }
        return change > 0 ? Graphics.COLOR_GREEN : Graphics.COLOR_RED;
    }
}

//! UP and DOWN go through the courts and on to the other rounds, START or a tap
//! enters a score. Holding UP opens the menu.
class RoundsDelegate extends WatchUi.BehaviorDelegate {
    private var _padel as PadelGame;
    private var _rounds as PadelRounds;
    private var _view as RoundsView;

    function initialize(padel as PadelGame, rounds as PadelRounds, view as RoundsView) {
        BehaviorDelegate.initialize();
        _padel = padel;
        _rounds = rounds;
        _view = view;
    }

    function onPreviousPage() as Boolean {
        _rounds.move(-1);
        return true;
    }

    function onNextPage() as Boolean {
        _rounds.move(1);
        return true;
    }

    //! Not onSelect, as a tap picks the court under the finger
    function onKey(event as KeyEvent) as Boolean {
        if (event.getKey() != WatchUi.KEY_ENTER) {
            return false;
        }
        var round = _rounds.getRound();
        if (round != null && !PadelRounds.isDone(round)) {
            enterScore();
        } else if (_rounds.getCurrent() != null) {
            _rounds.showCurrent();
        } else {
            onMenu();
        }
        return true;
    }

    function onTap(event as ClickEvent) as Boolean {
        var court = _view.courtAt(event.getCoordinates()[1]);
        var round = _rounds.getRound();
        if (court >= 0 && round != null && court < PadelRounds.matchesOf(round).size()) {
            _rounds.select(court);
            if (!PadelRounds.isDone(round)) {
                enterScore();
            }
        }
        return true;
    }

    function onBack() as Boolean {
        if (Recorder.isRecording()) {
            WatchUi.pushView(new StopMenu(), new StopMenuDelegate(), WatchUi.SLIDE_UP);
            return true;
        }
        return false;
    }

    function onMenu() as Boolean {
        PadelMenu.open(_padel, true);
        return true;
    }

    private function enterScore() as Void {
        var match = _rounds.getMatch();
        if (match == null) {
            return;
        }
        if (!_padel.canScore()) {
            _padel.say("Only for hosts");
        } else if (PadelRounds.isMatchDone(match)) {
            _padel.say("Edit on the phone");
        } else {
            var view = new ScoreView(match, _padel.getPointsPerMatch(), _rounds.method(:save));
            WatchUi.pushView(view, new ScoreDelegate(view), WatchUi.SLIDE_LEFT);
        }
    }
}
