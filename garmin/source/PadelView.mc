import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! The court from where you stand: the opponents on the other side of the net
//! at the top, your own team at the bottom
class PadelView extends WatchUi.View {
    private const TICK_MS = 1000;
    private const REFRESH_MS = 120000;

    private var _padel as PadelGame;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(padel as PadelGame) {
        View.initialize();
        _padel = padel;
    }

    function onShow() as Void {
        _timer.start(method(:onTick), TICK_MS, true);
        Pulse.start();
        // After a menu, it's only fetched when there's nothing to show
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
        // For the clock and heart rate, and so a notice goes away again
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var match = _padel.getMatch();
        if (match == null) {
            PadelDraw.noMatch(dc, _padel);
        } else {
            drawMatch(dc, _padel.getGame() as Dictionary, match);
        }
        PadelDraw.status(dc);
    }

    private function drawMatch(dc as Dc, game as Dictionary, match as Dictionary) as Void {
        var width = dc.getWidth();
        var height = dc.getHeight();
        var center = width / 2;
        var isResting = game["sittingOut"] == true && match["mine"] != true;
        PadelDraw.header(dc, _padel, isResting ? "You rest" : Stops.text(match["round"]));
        PadelDraw.teams(dc, match, _padel.countPoints("t"), _padel.countPoints("b"));

        if (_padel.isComplete()) {
            var barHeight = height * 11 / 100;
            dc.setColor(Graphics.COLOR_DK_GREEN, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(0, height / 2 - barHeight / 2, width, barHeight);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, center, height / 2, Graphics.FONT_XTINY, "START: save   BACK: undo", width * 92 / 100, Draw.CENTERED);
        } else {
            PadelDraw.net(dc);
        }

        var unsent = _padel.getUnsentCount();
        dc.setColor(unsent > 0 ? Graphics.COLOR_YELLOW : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var footer = unsent > 0 ? unsent + " unsent" : Stops.text(match["court"]);
        Draw.line(dc, center, height * 88 / 100, Graphics.FONT_XTINY, footer, width * 50 / 100, Draw.CENTERED);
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
        PadelMenu.open(_padel, false);
    }

    private function openStopMenu() as Void {
        WatchUi.pushView(new StopMenu(), new StopMenuDelegate(), WatchUi.SLIDE_UP);
    }
}

module PadelMenu {
    //! `isFinalOnly` is when points aren't counted, see RoundsView
    function open(padel as PadelGame, isFinalOnly as Boolean) as Void {
        var menu = new WatchUi.Menu2({:title => "Padel"});
        if (isFinalOnly) {
            menu.addItem(new WatchUi.MenuItem("Count points", "Instead of final scores", :count, null));
        } else {
            if (padel.getMatch() != null && padel.canScore()) {
                menu.addItem(new WatchUi.MenuItem("Enter score", "If you didn't count", :enter, null));
            }
            if (padel.getLastScored() != null && padel.canScore()) {
                menu.addItem(new WatchUi.MenuItem("Edit last score", null, :edit, null));
            }
            if (padel.getMatches().size() > 1) {
                menu.addItem(new WatchUi.MenuItem("Other match", null, :other, null));
            }
            if (padel.hasPoints()) {
                menu.addItem(new WatchUi.MenuItem("Reset points", null, :reset, null));
            }
            menu.addItem(new WatchUi.MenuItem("Final scores only", "For all courts", :final, null));
        }
        menu.addItem(new WatchUi.MenuItem("Refresh", null, :refresh, null));
        if (Recorder.isRecording()) {
            menu.addItem(new WatchUi.MenuItem("End activity", null, :end, null));
        } else {
            menu.addItem(new WatchUi.MenuItem("Record activity", null, :record, null));
        }
        if (!isFinalOnly && padel.hasPoints()) {
            // BACK takes back points, so this is the way out
            menu.addItem(new WatchUi.MenuItem("Leave", "Keeps the points", :leave, null));
        }
        WatchUi.pushView(menu, new PadelMenuDelegate(padel), WatchUi.SLIDE_UP);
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
            var view = new ScoreView(_padel.getMatch() as Dictionary, _padel.getPointsPerMatch(), _padel.method(:saveScore));
            WatchUi.switchToView(view, new ScoreDelegate(view), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :edit) {
            var view = new ScoreView(_padel.getLastScored() as Dictionary, _padel.getPointsPerMatch(), _padel.method(:saveFinalScore));
            WatchUi.switchToView(view, new ScoreDelegate(view), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :end) {
            WatchUi.switchToView(new StopMenu(), new StopMenuDelegate(), WatchUi.SLIDE_LEFT);
            return;
        }
        if (id == :count || id == :final) {
            PadelSettings.setFinalOnly(id == :final);
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
            Nav.openPadel(_padel, true);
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
