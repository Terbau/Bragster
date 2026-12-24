import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Position;
import Toybox.Timer;
import Toybox.WatchUi;

//! The next buses from the pinned stops, one stop at a time
class BusView extends WatchUi.View {
    private const CACHE_KEY = "stops";
    private const TICK_MS = 10000;
    //! Fetched every this many ticks while it's on the screen
    private const FETCH_TICKS = 3;
    private const ROWS = 4;

    private var _timer as Timer.Timer = new Timer.Timer();
    private var _ticks as Number = 0;
    private var _stops as Stops.StopList? = null;
    private var _index as Number = 0;
    private var _error as String? = null;
    private var _isFetching as Boolean = false;
    private var _location as Position.Location? = null;
    //! Once you've chosen a stop, they aren't moved around any more
    private var _hasChosen as Boolean = false;

    function initialize() {
        View.initialize();
        _location = Stops.roughLocation();
        var cached = Application.Storage.getValue(CACHE_KEY);
        if (cached instanceof Array) {
            _stops = Stops.nearestFirst(cached as Stops.StopList, _location);
        }
    }

    function onShow() as Void {
        Position.enableLocationEvents(Position.LOCATION_ONE_SHOT, method(:onPosition));
        _timer.start(method(:onTick), TICK_MS, true);
        fetch();
    }

    function onHide() as Void {
        _timer.stop();
        Position.enableLocationEvents(Position.LOCATION_DISABLE, method(:onPosition));
    }

    function onPosition(info as Position.Info) as Void {
        var accuracy = info.accuracy;
        if (accuracy == null || accuracy < Position.QUALITY_POOR || info.position == null) {
            return;
        }
        _location = info.position;
        var stops = _stops;
        if (stops != null && !_hasChosen) {
            _stops = Stops.nearestFirst(stops, _location);
        }
        WatchUi.requestUpdate();
    }

    function onTick() as Void {
        _ticks++;
        if (_ticks % FETCH_TICKS == 0) {
            fetch();
        }
        // The minutes left change on their own
        WatchUi.requestUpdate();
    }

    function fetch() as Void {
        if (_isFetching) {
            return;
        }
        _isFetching = true;
        Api.get("/api/watch/departures", Api.getToken(), method(:onDepartures));
    }

    function onDepartures(code as Number, data as Api.ResponseData) as Void {
        _isFetching = false;
        var stops = code == 200 ? Stops.parse(data) : null;
        if (code == 401) {
            Nav.showCode();
            return;
        }
        if (stops == null) {
            _error = Api.errorText(code);
        } else {
            _error = null;
            Application.Storage.setValue(CACHE_KEY, stops as Application.Storage.ValueType);
            var shown = _hasChosen ? currentName() : null;
            _stops = Stops.nearestFirst(stops, _location);
            _index = indexOf(shown);
        }
        WatchUi.requestUpdate();
    }

    private function currentName() as Object? {
        var stops = _stops;
        return stops != null && _index < stops.size() ? stops[_index]["name"] : null;
    }

    private function indexOf(name as Object?) as Number {
        var stops = _stops;
        if (stops != null && name != null) {
            for (var i = 0; i < stops.size(); i++) {
                if (name.equals(stops[i]["name"])) {
                    return i;
                }
            }
        }
        return 0;
    }

    function move(by as Number) as Void {
        var stops = _stops;
        if (stops == null || stops.size() < 2) {
            return;
        }
        _hasChosen = true;
        _index = (_index + by + stops.size()) % stops.size();
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var stops = _stops;
        var error = _error;
        if (stops == null) {
            Draw.message(dc, "Next bus", error == null ? "Loading..." : error);
            return;
        }
        if (stops.size() == 0) {
            Draw.message(dc, "No stops", "Pin a stop in the Bragster app, and it shows up here");
            return;
        }

        var width = dc.getWidth();
        var height = dc.getHeight();
        var stop = stops[_index];
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var name = Stops.text(stop["name"]);
        var nameWidth = width * 70 / 100;
        var nameFont = dc.getTextWidthInPixels(name, Graphics.FONT_TINY) > nameWidth ? Graphics.FONT_XTINY : Graphics.FONT_TINY;
        Draw.line(dc, width / 2, height * 16 / 100, nameFont, name, nameWidth, Draw.CENTERED);

        var departures = Stops.upcoming(stop);
        if (departures.size() == 0) {
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, width / 2, height / 2, Graphics.FONT_TINY, "No buses soon", width * 80 / 100, Draw.CENTERED);
        }
        for (var i = 0; i < departures.size() && i < ROWS; i++) {
            drawRow(dc, departures[i], height * (31 + 14 * i) / 100);
        }

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        if (error != null) {
            Draw.line(dc, width / 2, height * 87 / 100, Graphics.FONT_XTINY, error, width * 56 / 100, Draw.CENTERED);
        } else if (stops.size() > 1) {
            drawDots(dc, stops.size());
        }
    }

    private function drawRow(dc as Dc, departure as Dictionary, y as Number) as Void {
        var width = dc.getWidth();
        var font = Graphics.FONT_XTINY;
        var badgeWidth = width * 14 / 100;
        var badgeHeight = dc.getHeight() * 10 / 100;
        var left = width * 10 / 100;
        var right = width * 90 / 100;

        dc.setColor(Graphics.COLOR_DK_BLUE, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(left, y - badgeHeight / 2, badgeWidth, badgeHeight, 8);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, left + badgeWidth / 2, y, font, Stops.text(departure["line"]), badgeWidth, Draw.CENTERED);

        // Green is from the bus itself, gray is only the timetable
        var time = Stops.whenText(departure["at"] as Number);
        var timeWidth = dc.getTextWidthInPixels(time, font);
        dc.setColor(departure["live"] == true ? Graphics.COLOR_GREEN : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(right, y, font, time, Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER);

        var placeLeft = left + badgeWidth + width * 3 / 100;
        var platform = Stops.text(departure["platform"]);
        if (platform.length() > 0) {
            // Some are only a number, which would look like a line
            if (platform.toNumber() != null) {
                platform = "P" + platform;
            }
            platform += " ";
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(placeLeft, y, font, platform, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
            placeLeft += dc.getTextWidthInPixels(platform, font);
        }
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, placeLeft, y, font, Stops.text(departure["to"]), right - timeWidth - width * 3 / 100 - placeLeft, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawDots(dc as Dc, count as Number) as Void {
        var gap = 16;
        var x = dc.getWidth() / 2 - (count - 1) * gap / 2;
        for (var i = 0; i < count; i++) {
            dc.setColor(i == _index ? Graphics.COLOR_WHITE : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x + i * gap, dc.getHeight() * 88 / 100, 4);
        }
    }
}

//! Up and down change the stop, START fetches the times again
class BusDelegate extends WatchUi.BehaviorDelegate {
    private var _view as BusView;

    function initialize(view as BusView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onNextPage() as Boolean {
        _view.move(1);
        return true;
    }

    function onPreviousPage() as Boolean {
        _view.move(-1);
        return true;
    }

    function onSelect() as Boolean {
        _view.fetch();
        return true;
    }

    //! Opened from the glance, there's no menu to go back to
    function onMenu() as Boolean {
        WatchUi.pushView(new MainMenu(), new MainMenuDelegate(), WatchUi.SLIDE_UP);
        return true;
    }
}
