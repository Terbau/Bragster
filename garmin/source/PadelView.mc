import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! The court from where you stand: the opponents on the other side of the net
//! at the top, your own team at the bottom
class PadelView extends WatchUi.View {
    private const TICK_MS = 3000;

    private var _padel as PadelGame;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(padel as PadelGame) {
        View.initialize();
        _padel = padel;
    }

    function onShow() as Void {
        _timer.start(method(:onTick), TICK_MS, true);
        // After a menu, it's only fetched when there's nothing to show
        if (!_padel.isLoaded()) {
            _padel.refresh();
        }
    }

    function onHide() as Void {
        _timer.stop();
    }

    function onTick() as Void {
        _padel.tick();
        // So a notice goes away again
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var game = _padel.getGame();
        var match = _padel.getMatch();
        if (match != null) {
            drawMatch(dc, game as Dictionary, match);
        } else if (game == null) {
            var notice = _padel.getNotice();
            if (notice != null) {
                Draw.message(dc, "Padel", notice);
            } else if (_padel.isLoaded()) {
                Draw.message(dc, "No game now", "Start one in the Bragster app, and it shows up here");
            } else {
                Draw.message(dc, "Padel", "Loading...");
            }
        } else if (game["finished"] instanceof Dictionary) {
            drawResult(dc, game["finished"] as Dictionary);
        } else {
            Draw.message(dc, "Well played", _padel.getUnsentCount() > 0
                ? "The score is sent when the phone is connected"
                : "Waiting for the next round");
        }
        drawRecording(dc);
    }

    private function drawMatch(dc as Dc, game as Dictionary, match as Dictionary) as Void {
        var width = dc.getWidth();
        var height = dc.getHeight();
        var center = width / 2;
        var isMine = match["mine"] == true;
        var isComplete = _padel.isComplete();

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var notice = _padel.getNotice();
        var header = Stops.text(match["round"]);
        if (notice != null) {
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            header = notice;
        } else if (game["sittingOut"] == true && !isMine) {
            header = "You rest";
        }
        Draw.line(dc, center, height * 11 / 100, Graphics.FONT_XTINY, header, width * 58 / 100, Draw.CENTERED);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, center, height * 21 / 100, Graphics.FONT_XTINY, names(match["top"]), width * 78 / 100, Draw.CENTERED);
        dc.drawText(center, height * 36 / 100, Graphics.FONT_NUMBER_MEDIUM, _padel.countPoints("t").toString(), Draw.CENTERED);

        // Your own team stands out
        dc.setColor(isMine ? Graphics.COLOR_GREEN : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(center, height * 65 / 100, Graphics.FONT_NUMBER_MEDIUM, _padel.countPoints("b").toString(), Draw.CENTERED);
        Draw.line(dc, center, height * 80 / 100, Graphics.FONT_XTINY, names(match["bottom"]), width * 78 / 100, Draw.CENTERED);

        if (isComplete) {
            var barHeight = height * 11 / 100;
            dc.setColor(Graphics.COLOR_DK_GREEN, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(0, height / 2 - barHeight / 2, width, barHeight);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, center, height / 2, Graphics.FONT_XTINY, "START: save   BACK: undo", width * 92 / 100, Draw.CENTERED);
        } else {
            dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(3);
            dc.drawLine(width * 12 / 100, height / 2, width * 88 / 100, height / 2);
        }

        var unsent = _padel.getUnsentCount();
        dc.setColor(unsent > 0 ? Graphics.COLOR_YELLOW : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var footer = unsent > 0 ? unsent + " unsent" : Stops.text(match["court"]);
        Draw.line(dc, center, height * 90 / 100, Graphics.FONT_XTINY, footer, width * 50 / 100, Draw.CENTERED);
    }

    private function drawResult(dc as Dc, result as Dictionary) as Void {
        var text = Stops.text(result["points"]) + " points";
        if (result["rank"] != null) {
            text += "\nYou came number " + Stops.text(result["rank"]);
        }
        Draw.message(dc, Stops.text(result["winner"]) + " won", text);
    }

    private function drawRecording(dc as Dc) as Void {
        if (Recorder.isRecording()) {
            dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(dc.getWidth() / 2, dc.getHeight() * 4 / 100, 5);
        }
    }

    private function names(team as Object?) as String {
        var result = "";
        if (team instanceof Array) {
            for (var i = 0; i < team.size(); i++) {
                result += (i > 0 ? " / " : "") + Stops.text(team[i]);
            }
        }
        return result;
    }
}

//! UP is a point to the team at the top, DOWN to the one at the bottom, and
//! BACK takes the last one back. Tapping a half of the screen works too.
class PadelDelegate extends WatchUi.BehaviorDelegate {
    private var _padel as PadelGame;

    function initialize(padel as PadelGame) {
        BehaviorDelegate.initialize();
        _padel = padel;
    }

    //! Not onNextPage and onPreviousPage, as a swipe would then give a point
    function onKey(event as KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_UP) {
            _padel.addPoint("t");
        } else if (key == WatchUi.KEY_DOWN) {
            _padel.addPoint("b");
        } else if (key == WatchUi.KEY_ENTER) {
            if (_padel.isComplete()) {
                _padel.saveCounted();
            } else {
                openMenu();
            }
        } else {
            return false;
        }
        return true;
    }

    function onTap(event as ClickEvent) as Boolean {
        var middle = System.getDeviceSettings().screenHeight / 2;
        _padel.addPoint(event.getCoordinates()[1] < middle ? "t" : "b");
        return true;
    }

    function onBack() as Boolean {
        if (_padel.hasPoints()) {
            _padel.undo();
            return true;
        }
        if (Recorder.isRecording()) {
            openStopMenu();
            return true;
        }
        return false;
    }

    function onMenu() as Boolean {
        openMenu();
        return true;
    }

    private function openMenu() as Void {
        var menu = new WatchUi.Menu2({:title => "Padel"});
        if (_padel.getMatch() != null && _padel.canScore()) {
            menu.addItem(new WatchUi.MenuItem("Enter score", "If you didn't count", :enter, null));
        }
        if (_padel.getMatches().size() > 1) {
            menu.addItem(new WatchUi.MenuItem("Other match", null, :other, null));
        }
        if (_padel.hasPoints()) {
            menu.addItem(new WatchUi.MenuItem("Reset points", null, :reset, null));
        }
        menu.addItem(new WatchUi.MenuItem("Refresh", null, :refresh, null));
        if (Recorder.isRecording()) {
            menu.addItem(new WatchUi.MenuItem("End activity", null, :end, null));
        } else {
            menu.addItem(new WatchUi.MenuItem("Record activity", null, :record, null));
        }
        if (_padel.hasPoints()) {
            // BACK takes back points, so this is the way out
            menu.addItem(new WatchUi.MenuItem("Leave", "Keeps the points", :leave, null));
        }
        WatchUi.pushView(menu, new PadelMenuDelegate(_padel), WatchUi.SLIDE_UP);
    }

    private function openStopMenu() as Void {
        WatchUi.pushView(new StopMenu(), new StopMenuDelegate(), WatchUi.SLIDE_UP);
    }
}

class PadelMenuDelegate extends WatchUi.Menu2InputDelegate {
    private var _padel as PadelGame;

    function initialize(padel as PadelGame) {
        Menu2InputDelegate.initialize();
        _padel = padel;
    }

    function onSelect(item as MenuItem) as Void {
        var id = item.getId();
        if (id == :enter) {
            var view = new ScoreView(_padel);
            WatchUi.switchToView(view, new ScoreDelegate(view), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :end) {
            WatchUi.switchToView(new StopMenu(), new StopMenuDelegate(), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :other) {
            _padel.showNextMatch();
        } else if (id == :reset) {
            _padel.reset();
        } else if (id == :refresh) {
            _padel.refresh();
        } else if (id == :record) {
            Recorder.start();
        }
        WatchUi.popView(WatchUi.SLIDE_DOWN);
        if (id == :leave) {
            WatchUi.popView(WatchUi.SLIDE_RIGHT);
        }
    }
}

class StopMenu extends WatchUi.Menu2 {
    function initialize() {
        Menu2.initialize({:title => "End activity?"});
        addItem(new WatchUi.MenuItem("Keep playing", null, :keep, null));
        addItem(new WatchUi.MenuItem("Save activity", null, :save, null));
        addItem(new WatchUi.MenuItem("Discard activity", null, :discard, null));
    }
}

class StopMenuDelegate extends WatchUi.Menu2InputDelegate {
    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as MenuItem) as Void {
        var id = item.getId();
        if (id == :discard) {
            WatchUi.switchToView(new WatchUi.Confirmation("Discard activity?"), new DiscardDelegate(), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :save) {
            Recorder.save();
        }
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}

class DiscardDelegate extends WatchUi.ConfirmationDelegate {
    function initialize() {
        ConfirmationDelegate.initialize();
    }

    //! The confirmation closes itself
    function onResponse(response as Confirm) as Boolean {
        if (response == WatchUi.CONFIRM_YES) {
            Recorder.discard();
        }
        return true;
    }
}
