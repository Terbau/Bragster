import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Position;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! The next buses from one stop at a time, see BusStops
class BusView extends WatchUi.View {
    private const TICK_MS = 10000;
    //! Fetched every this many ticks while it's on the screen
    private const FETCH_TICKS = 3;
    //! And where you are is found again every this many
    private const LOCATE_TICKS = 6;
    private const ROWS = 4;
    private const TO_SENTRUM = 0x55CCFF;

    private var _stops as BusStops;
    private var _timer as Timer.Timer = new Timer.Timer();
    //! For the second line of a departure, as the built-in fonts are too big
    private var _small as Graphics.VectorFont?;
    private var _ticks as Number = 0;

    function initialize(stops as BusStops) {
        View.initialize();
        _stops = stops;
        if (Graphics has :getVectorFont) {
            _small = Graphics.getVectorFont({
                :face => ["RobotoCondensedRegular", "RobotoRegular"],
                :size => System.getDeviceSettings().screenHeight * 7 / 100
            });
        }
    }

    function onShow() as Void {
        locate();
        _timer.start(method(:onTick), TICK_MS, true);
        _stops.refresh();
    }

    function onHide() as Void {
        _timer.stop();
        stopLocating();
    }

    private function locate() as Void {
        Position.enableLocationEvents(Position.LOCATION_CONTINUOUS, method(:onPosition));
    }

    private function stopLocating() as Void {
        Position.enableLocationEvents(Position.LOCATION_DISABLE, method(:onPosition));
    }

    function onPosition(info as Position.Info) as Void {
        var position = info.position;
        var accuracy = info.accuracy;
        if (position == null || accuracy == null || accuracy < Position.QUALITY_POOR) {
            return;
        }
        _stops.setLocation(position);
        if (accuracy >= Position.QUALITY_USABLE) {
            // Good enough, so the GPS is off until the next time
            stopLocating();
        }
    }

    function onTick() as Void {
        _ticks++;
        if (_ticks % FETCH_TICKS == 0) {
            _stops.refresh();
        }
        if (_ticks % LOCATE_TICKS == 0) {
            locate();
        }
        // The minutes left change on their own
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var width = dc.getWidth();
        var height = dc.getHeight();
        var isNearby = _stops.isNearby();
        var stops = _stops.getStops();
        var stop = _stops.getStop();
        var error = _stops.getError();

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 92 / 100, Graphics.FONT_XTINY, isNearby ? "START: pinned" : "START: nearby", width * 52 / 100, Draw.CENTERED);
        if (stop == null) {
            var title = isNearby ? "Nearby" : "Pinned";
            if (stops != null) {
                Draw.message(dc, title, isNearby ? "No other stops around here" : "Pin a stop in the Bragster app, and it shows up here");
            } else if (error != null) {
                Draw.message(dc, title, error);
            } else {
                Draw.message(dc, title, isNearby && !_stops.hasLocation() ? "Finding where you are..." : "Loading...");
            }
            return;
        }

        var label = isNearby ? "Nearby" : "Pinned";
        var distance = _stops.getDistance();
        if (distance != null) {
            label += " - " + distance;
        }
        Draw.line(dc, width / 2, height * 8 / 100, Graphics.FONT_XTINY, label, width * 50 / 100, Draw.CENTERED);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var name = Stops.text(stop["name"]);
        var nameWidth = width * 74 / 100;
        var nameFont = dc.getTextWidthInPixels(name, Graphics.FONT_TINY) > nameWidth ? Graphics.FONT_XTINY : Graphics.FONT_TINY;
        Draw.line(dc, width / 2, height * 18 / 100, nameFont, name, nameWidth, Draw.CENTERED);

        var departures = Stops.upcoming(stop);
        if (departures.size() == 0) {
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            var text = stop["departures"] != null ? "No buses soon" : (error != null ? error : "Loading...");
            Draw.line(dc, width / 2, height / 2, Graphics.FONT_TINY, text, width * 80 / 100, Draw.CENTERED);
        }
        for (var i = 0; i < departures.size() && i < ROWS; i++) {
            drawRow(dc, departures[i], height * (32 + 13 * i) / 100);
        }

        if (error != null && departures.size() > 0) {
            // The times are from before
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, width / 2, height * 83 / 100, Graphics.FONT_XTINY, error, width * 68 / 100, Draw.CENTERED);
        } else if ((stops as Stops.StopList).size() > 1) {
            drawDots(dc, (stops as Stops.StopList).size(), _stops.getIndex());
        }
    }

    private function drawRow(dc as Dc, departure as Dictionary, y as Number) as Void {
        var width = dc.getWidth();
        var font = Graphics.FONT_XTINY;
        var badgeWidth = width * 14 / 100;
        var badgeHeight = dc.getHeight() * 10 / 100;
        var left = width * 10 / 100;
        var right = width * 90 / 100;

        // AtB's or Ruter's own colours for the line
        dc.setColor(Stops.color(departure["bg"], Graphics.COLOR_DK_BLUE), Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(left, y - badgeHeight / 2, badgeWidth, badgeHeight, 8);
        dc.setColor(Stops.color(departure["fg"], Graphics.COLOR_WHITE), Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, left + badgeWidth / 2, y, font, Stops.text(departure["line"]), badgeWidth, Draw.CENTERED);

        // Green is from the bus itself, gray is only the timetable
        var time = Stops.whenText(departure["at"] as Number);
        var timeWidth = dc.getTextWidthInPixels(time, font);
        dc.setColor(departure["live"] == true ? Graphics.COLOR_GREEN : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(right, y, font, time, Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER);

        var placeLeft = left + badgeWidth + width * 3 / 100;
        var placeRight = right - timeWidth - width * 3 / 100;
        var placeY = y;
        var onLeft = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
        var platform = Stops.text(departure["platform"]);
        // Some are only a number, which would look like a line
        if (platform.toNumber() != null) {
            platform = "P" + platform;
        }
        if (platform.length() > 0) {
            platform += " ";
        }

        var sentrum = departure["sentrum"];
        var small = _small;
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        if (sentrum != null && small != null) {
            // Which way it goes, under where it ends up
            var smallY = y + dc.getHeight() * 37 / 1000;
            placeY -= dc.getHeight() * 27 / 1000;
            dc.drawText(placeLeft, smallY, small, platform, onLeft);
            var isTo = sentrum.equals("to");
            dc.setColor(isTo ? TO_SENTRUM : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(placeLeft + dc.getTextWidthInPixels(platform, small), smallY, small, isTo ? "To sentrum" : "From sentrum", onLeft);
        } else {
            dc.drawText(placeLeft, y, font, platform, onLeft);
            placeLeft += dc.getTextWidthInPixels(platform, font);
        }
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, placeLeft, placeY, font, Stops.text(departure["to"]), placeRight - placeLeft, onLeft);
    }

    private function drawDots(dc as Dc, count as Number, index as Number) as Void {
        var gap = 16;
        var x = dc.getWidth() / 2 - (count - 1) * gap / 2;
        for (var i = 0; i < count; i++) {
            dc.setColor(i == index ? Graphics.COLOR_WHITE : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x + i * gap, dc.getHeight() * 83 / 100, 4);
        }
    }
}

//! UP and DOWN change the stop, START changes between pinned and nearby
class BusDelegate extends WatchUi.BehaviorDelegate {
    private var _stops as BusStops;

    function initialize(stops as BusStops) {
        BehaviorDelegate.initialize();
        _stops = stops;
    }

    function onNextPage() as Boolean {
        _stops.move(1);
        return true;
    }

    function onPreviousPage() as Boolean {
        _stops.move(-1);
        return true;
    }

    function onSelect() as Boolean {
        _stops.switchTab();
        return true;
    }

    //! Opened from the glance, there's no menu to go back to
    function onMenu() as Boolean {
        WatchUi.pushView(new MainMenu(), new MainMenuDelegate(), WatchUi.SLIDE_UP);
        return true;
    }
}
