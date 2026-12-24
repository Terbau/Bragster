import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! Picks the final score of a match that wasn't counted point by point. One
//! number is enough, as the other team gets the rest of the points.
class ScoreView extends WatchUi.View {
    private var _padel as PadelGame;
    private var _bottom as Number;

    function initialize(padel as PadelGame) {
        View.initialize();
        _padel = padel;
        _bottom = padel.getPointsPerMatch() / 2;
    }

    function change(by as Number) as Void {
        var count = _padel.getPointsPerMatch() + 1;
        _bottom = (_bottom + by + count) % count;
        WatchUi.requestUpdate();
    }

    function save() as Void {
        _padel.saveScore(_bottom);
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var match = _padel.getMatch();
        var width = dc.getWidth();
        var height = dc.getHeight();
        var top = _padel.getPointsPerMatch() - _bottom;
        var isMine = match != null && match["mine"] == true;
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 20 / 100, Graphics.FONT_XTINY, isMine ? "Them - You" : "Top - Bottom", width * 70 / 100, Draw.CENTERED);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(width / 2, height / 2, Graphics.FONT_NUMBER_MEDIUM, top + "-" + _bottom, Draw.CENTERED);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 80 / 100, Graphics.FONT_XTINY, "START: save", width * 70 / 100, Draw.CENTERED);
    }
}

class ScoreDelegate extends WatchUi.BehaviorDelegate {
    private var _view as ScoreView;

    function initialize(view as ScoreView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    //! UP and swiping down give the team at the bottom one more
    function onPreviousPage() as Boolean {
        _view.change(1);
        return true;
    }

    function onNextPage() as Boolean {
        _view.change(-1);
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
