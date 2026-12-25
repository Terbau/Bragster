import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Picks the final score of a match that wasn't counted point by point. The
//! teams always share all the points, so more to one is less to the other.
class ScoreView extends WatchUi.View {
    typedef SaveCallback as Method(match as Dictionary, bottom as Number) as Void;

    private var _match as Dictionary;
    private var _points as Number;
    private var _bottom as Number;
    private var _onSave as SaveCallback;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(match as Dictionary, points as Number, onSave as SaveCallback) {
        View.initialize();
        _match = match;
        _points = points;
        _bottom = points / 2;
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
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 12 / 100, Graphics.FONT_XTINY, Stops.text(_match["court"]), width * 58 / 100, Draw.CENTERED);
        PadelDraw.teams(dc, _match, _points - _bottom, _bottom);
        PadelDraw.net(dc);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 88 / 100, Graphics.FONT_XTINY, "START: save", width * 54 / 100, Draw.CENTERED);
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
