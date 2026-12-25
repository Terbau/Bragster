import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Picks the final score of a match that wasn't counted point by point. The
//! teams always share all the points, so more to one is less to the other.
//! A match that already has a score is edited, which is all in orange.
class ScoreView extends WatchUi.View {
    typedef SaveCallback as Method(match as Dictionary, bottom as Number) as Void;

    private var _match as Dictionary;
    private var _points as Number;
    private var _bottom as Number;
    private var _onSave as SaveCallback;
    //! The score to change, null when there's none yet
    private var _before as Array<Number>?;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(match as Dictionary, points as Number, onSave as SaveCallback) {
        View.initialize();
        _match = match;
        _points = points;
        var before = match["score"] as Array<Number>?;
        _before = before;
        _bottom = before == null ? points / 2 : before[1];
        _onSave = onSave;
    }

    function onShow() as Void {
        // For the clock and heart rate
        _timer.start(method(:onTick), 1000, true);
        Pulse.start();
    }

    function onHide() as Void {
        _timer.stop();
        Pulse.stop();
    }

    function onTick() as Void {
        WatchUi.requestUpdate();
    }

    //! More points to the team at the bottom, or fewer. Goes round at the ends.
    function change(by as Number) as Void {
        var count = _points + 1;
        _bottom = (_bottom + by + count) % count;
        WatchUi.requestUpdate();
    }

    function save() as Void {
        _onSave.invoke(_match, _bottom);
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var width = dc.getWidth();
        var height = dc.getHeight();
        var before = _before;
        var court = Stops.text(_match["court"]);
        var color = before == null ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_ORANGE;
        PadelDraw.teams(dc, _match, _points - _bottom, _bottom);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        if (before == null) {
            Draw.line(dc, width / 2, height * 12 / 100, Graphics.FONT_XTINY, court, width * 58 / 100, Draw.CENTERED);
            PadelDraw.net(dc);
        } else {
            Draw.line(dc, width / 2, height * 12 / 100, Graphics.FONT_XTINY, "Edit " + court, width * 58 / 100, Draw.CENTERED);
            dc.setPenWidth(10);
            dc.drawCircle(width / 2, height / 2, width / 2 - 5);
            var barHeight = height * 9 / 100;
            dc.fillRectangle(0, (height - barHeight) / 2, width, barHeight);
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, width / 2, height / 2, Graphics.FONT_XTINY, "EDITING - was " + before[0] + "-" + before[1], width * 88 / 100, Draw.CENTERED);
        }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 88 / 100, Graphics.FONT_XTINY, before == null ? "START: save" : "START: replace", width * 54 / 100, Draw.CENTERED);
        PadelDraw.status(dc);
    }
}

//! UP and DOWN give the team at the top or the bottom one more, and so does
//! tapping its half, like when counting points
class ScoreDelegate extends WatchUi.BehaviorDelegate {
    private var _view as ScoreView;

    function initialize(view as ScoreView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onPreviousPage() as Boolean {
        _view.change(-1);
        return true;
    }

    function onNextPage() as Boolean {
        _view.change(1);
        return true;
    }

    function onTap(event as ClickEvent) as Boolean {
        var middle = System.getDeviceSettings().screenHeight / 2;
        _view.change(event.getCoordinates()[1] < middle ? -1 : 1);
        return true;
    }

    //! Not onSelect, as an accidental tap would then save it
    function onKey(event as KeyEvent) as Boolean {
        if (event.getKey() != WatchUi.KEY_ENTER) {
            return false;
        }
        _view.save();
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
        return true;
    }
}
