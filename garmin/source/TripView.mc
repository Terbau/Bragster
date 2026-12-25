import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! The trip as on the phone's Lock Screen. The countdowns and the ring run by
//! themselves between the updates.
class TripView extends WatchUi.View {
    private const TICK_MS = 1000;
    private const FETCH_MS = 8000;
    //! How long the detail and a notice are shown in turn
    private const TURN_MS = 4000;

    private var _timer as Timer.Timer = new Timer.Timer();
    private var _trip as Dictionary?;
    private var _isLoaded as Boolean = false;
    private var _isFetching as Boolean = false;
    private var _fetchedAt as Number = 0;
    private var _error as String? = null;

    function initialize() {
        View.initialize();
        _trip = Trip.cached();
    }

    function onShow() as Void {
        _timer.start(method(:onTick), TICK_MS, true);
        fetch();
    }

    function onHide() as Void {
        _timer.stop();
    }

    function onTick() as Void {
        if (System.getTimer() - _fetchedAt > FETCH_MS) {
            fetch();
        }
        WatchUi.requestUpdate();
    }

    private function fetch() as Void {
        if (_isFetching) {
            return;
        }
        _isFetching = true;
        _fetchedAt = System.getTimer();
        Api.get("/api/watch/trip", Api.getToken(), method(:onTrip));
    }

    function onTrip(code as Number, data as Api.ResponseData) as Void {
        _isFetching = false;
        if (code == 200) {
            _isLoaded = true;
            _error = null;
            _trip = Trip.receive(data);
        } else if (code == 401) {
            Nav.showCode();
            return;
        } else {
            _error = Api.errorText(code);
        }
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var trip = _trip;
        if (trip != null) {
            drawTrip(dc, trip);
        } else if (_error != null) {
            Draw.message(dc, "My trip", _error as String);
        } else if (_isLoaded) {
            Draw.message(dc, "No trip now", "Start one in the Bragster app, and it shows up here");
        } else {
            Draw.message(dc, "My trip", "Loading...");
        }
    }

    private function drawTrip(dc as Dc, trip as Dictionary) as Void {
        drawProgress(dc, trip);
        drawHeader(dc, trip);
        var headline = Stops.text(trip["headline"]);
        var detail = Stops.text(trip["detail"]);
        var notice = Stops.text(trip["notice"]);
        var white = Graphics.COLOR_WHITE;
        var gray = Graphics.COLOR_LT_GRAY;
        var to = trip["countdownTo"] as Number?;
        if (to == null) {
            // Like when you're there, or while a route is found
            drawText(dc, headline, white, 24, 26, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY]);
            drawText(dc, notice.length() > 0 ? notice : detail, notice.length() > 0 ? Graphics.COLOR_ORANGE : gray, 52, 34, [Graphics.FONT_XTINY]);
            return;
        }

        var hasStatus = drawStatus(dc, trip);
        drawText(dc, headline, white, hasStatus ? 25 : 18, hasStatus ? 18 : 24, [Graphics.FONT_TINY, Graphics.FONT_XTINY]);

        var center = dc.getWidth() / 2;
        var height = dc.getHeight();
        dc.setColor(gray, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, center, height * 47 / 100, Graphics.FONT_XTINY, Stops.text(trip["countdownLabel"]), dc.getWidth() * 84 / 100, Draw.CENTERED);
        dc.setColor(white, Graphics.COLOR_TRANSPARENT);
        dc.drawText(center, height * 59 / 100, Graphics.FONT_NUMBER_MEDIUM, Trip.countdownText(to), Draw.CENTERED);

        if (trip["urgent"] == true && notice.length() > 0) {
            dc.setColor(Graphics.COLOR_ORANGE, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(0, height * 68 / 100, dc.getWidth(), height * 18 / 100);
            drawText(dc, notice, Graphics.COLOR_BLACK, 67, 20, [Graphics.FONT_XTINY]);
        } else if (notice.length() > 0 && (detail.length() == 0 || System.getTimer() / TURN_MS % 2 == 0)) {
            drawText(dc, notice, Graphics.COLOR_ORANGE, 67, 20, [Graphics.FONT_XTINY]);
        } else {
            drawText(dc, detail, gray, 67, 20, [Graphics.FONT_XTINY]);
        }

        var second = trip["secondaryTo"] as Number?;
        if (second != null) {
            var text = shortLabel(Stops.text(trip["secondaryLabel"])) + " in " + Trip.countdownText(second);
            dc.setColor(white, Graphics.COLOR_TRANSPARENT);
            Draw.line(dc, center, height * 91 / 100, Graphics.FONT_XTINY, text, dc.getWidth() * 56 / 100, Draw.CENTERED);
        }
    }

    //! Where the trip ends and when, unless it isn't up to date
    private function drawHeader(dc as Dc, trip as Dictionary) as Void {
        var center = dc.getWidth() / 2;
        var y = dc.getHeight() * 11 / 100;
        var width = dc.getWidth() * 56 / 100;
        var font = Graphics.FONT_XTINY;
        var isStale = Trip.secondsSince(trip) > Trip.STALE_S && !Stops.text(trip["step"]).equals("arrived");
        if (_error != null || isStale) {
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            var text = _error != null ? _error as String : "Last seen " + Stops.clockText(trip["at"] as Number);
            Draw.line(dc, center, y, font, text, width, Draw.CENTERED);
            return;
        }
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var arrival = trip["arrival"] as Number?;
        var time = arrival == null ? "" : " " + Stops.clockText(arrival);
        var timeWidth = dc.getTextWidthInPixels(time, font);
        var fitted = Graphics.fitTextToArea(Stops.text(trip["destination"]), font, width - timeWidth, dc.getFontHeight(font), true);
        dc.drawText(center, y, font, (fitted == null ? "" : fitted) + time, Draw.CENTERED);
    }

    //! The line to take, and how much is known about where it is. False when
    //! there's nothing to say.
    private function drawStatus(dc as Dc, trip as Dictionary) as Boolean {
        var font = Graphics.FONT_XTINY;
        var line = Stops.text(trip["line"]);
        var text = "";
        var color = Graphics.COLOR_ORANGE;
        if (trip["inSight"] == true) {
            text = "In sight";
            color = Graphics.COLOR_GREEN;
        } else if (trip["mayHaveLeft"] == true) {
            text = "May have left";
        } else if (trip["noLive"] == true) {
            text = "Not live";
        }
        if (line.length() == 0 && text.length() == 0) {
            return false;
        }
        var padding = dc.getWidth() * 2 / 100;
        var badge = line.length() == 0 ? 0 : dc.getTextWidthInPixels(line, font) + 4 * padding;
        var gap = badge > 0 && text.length() > 0 ? 2 * padding : 0;
        var y = dc.getHeight() * 21 / 100;
        var x = (dc.getWidth() - badge - gap - dc.getTextWidthInPixels(text, font)) / 2;
        if (badge > 0) {
            var badgeHeight = dc.getHeight() * 9 / 100;
            dc.setColor(Stops.color(trip["bg"], Graphics.COLOR_YELLOW), Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(x, y - badgeHeight / 2, badge, badgeHeight, 8);
            dc.setColor(Stops.color(trip["fg"], Graphics.COLOR_BLACK), Graphics.COLOR_TRANSPARENT);
            dc.drawText(x + badge / 2, y, font, line, Draw.CENTERED);
        }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x + badge + gap, y, font, text, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        return true;
    }

    //! A ring around the screen, that fills up as the bus gets closer
    private function drawProgress(dc as Dc, trip as Dictionary) as Void {
        var part = Trip.progress(trip);
        if (part == null) {
            return;
        }
        var center = dc.getWidth() / 2;
        var radius = center - 5;
        dc.setPenWidth(8);
        dc.setColor(0x2A2A2A, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(center, center, radius);
        var degrees = (part * 360).toNumber();
        dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        if (degrees >= 360) {
            dc.drawCircle(center, center, radius);
        } else if (degrees > 0) {
            dc.drawArc(center, center, radius, Graphics.ARC_CLOCKWISE, 90, (450 - degrees) % 360);
        }
    }

    //! Over as many lines as there's room for. `top` and `height` are in percent.
    private function drawText(dc as Dc, text as String, color as Number, top as Number, height as Number, fonts as Array<Graphics.FontDefinition>) as Void {
        // The screen is round, so there's less room at the bottom
        var width = dc.getWidth() * (top < 50 ? 84 : 76) / 100;
        new WatchUi.TextArea({
            :text => text,
            :color => color,
            :backgroundColor => Graphics.COLOR_TRANSPARENT,
            :font => fonts,
            :justification => Draw.CENTERED,
            :locX => (dc.getWidth() - width) / 2,
            :locY => dc.getHeight() * top / 100,
            :width => width,
            :height => dc.getHeight() * height / 100
        }).draw(dc);
    }

    //! "Line 3 leaves in" is too long next to the time, at the bottom
    private function shortLabel(label as String) as String {
        var end = label.find(" leaves in");
        if (end == null) {
            end = label.find(" likely leaves in");
        }
        if (end == null) {
            end = label.find(" scheduled in");
        }
        if (end == null) {
            end = label.find(" in");
        }
        return end == null ? label : label.substring(0, end) as String;
    }
}

class TripDelegate extends WatchUi.BehaviorDelegate {
    private var _isFirst as Boolean;

    //! `isFirst` is when it was opened from the glance, with nothing under it
    function initialize(isFirst as Boolean) {
        BehaviorDelegate.initialize();
        _isFirst = isFirst;
    }

    function onBack() as Boolean {
        if (_isFirst) {
            WatchUi.switchToView(new MainMenu(), new MainMenuDelegate(), WatchUi.SLIDE_RIGHT);
            return true;
        }
        return false;
    }
}
