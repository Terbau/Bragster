import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! The next two buses from the nearest pinned stop, among the glances. During a
//! trip followed in the phone app, it's what to do now instead.
(:glance)
class BusGlance extends WatchUi.GlanceView {
    private const CACHE_KEY = "glanceStops";

    private var _stops as Stops.StopList? = null;
    private var _trip as Dictionary? = null;
    private var _message as String = "Loading...";

    function initialize() {
        GlanceView.initialize();
    }

    function onShow() as Void {
        var token = Api.getToken();
        if (token == null) {
            _message = "Open to link";
            return;
        }
        _trip = Trip.cached();
        // The times are still right a while after they were fetched
        var cached = Application.Storage.getValue(CACHE_KEY);
        if (cached instanceof Array) {
            _stops = Stops.byDistance(cached as Stops.StopList, Stops.roughLocation());
        }
        Api.get("/api/watch/departures?count=3", token, method(:onDepartures));
    }

    function onDepartures(code as Number, data as Api.ResponseData) as Void {
        var stops = code == 200 ? Stops.parse(data) : null;
        if (stops != null) {
            Application.Storage.setValue(CACHE_KEY, stops as Application.Storage.ValueType);
            _stops = Stops.byDistance(stops, Stops.roughLocation());
            _trip = Trip.receive(data);
        } else if (code == 401) {
            _stops = null;
            _trip = null;
            _message = "Open to link";
        } else {
            _message = Api.errorText(code);
        }
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var trip = _trip;
        if (trip != null) {
            drawTrip(dc, trip);
            return;
        }
        var title = "Bragster";
        var departures = [] as Array<Dictionary>;
        var message = _message;
        var stops = _stops;
        if (stops != null) {
            if (stops.size() == 0) {
                message = "Pin a stop in the app";
            } else {
                title = Stops.text(stops[0]["name"]);
                departures = Stops.upcoming(stops[0]);
                message = "No buses soon";
            }
        }

        var font = Graphics.FONT_GLANCE;
        var lineHeight = dc.getFontHeight(font);
        var top = (dc.getHeight() - 2 * lineHeight) / 2;
        dc.drawText(0, top, font, fit(dc, title, font, dc.getWidth()), Graphics.TEXT_JUSTIFY_LEFT);

        var y = top + lineHeight;
        if (departures.size() == 0) {
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(0, y, font, fit(dc, message, font, dc.getWidth()), Graphics.TEXT_JUSTIFY_LEFT);
            return;
        }
        // Like "3 4 min  22 9 min", as many as there's room for
        var x = 0;
        for (var i = 0; i < departures.size(); i++) {
            var line = Stops.text(departures[i]["line"]) + " ";
            var time = Stops.whenText(departures[i]["at"] as Number);
            var lineWidth = dc.getTextWidthInPixels(line, font);
            var width = lineWidth + dc.getTextWidthInPixels(time, font);
            if (i > 0 && x + width > dc.getWidth()) {
                break;
            }
            dc.setColor(Stops.color(departures[i]["bg"], Graphics.COLOR_BLUE), Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, y, font, line, Graphics.TEXT_JUSTIFY_LEFT);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x + lineWidth, y, font, time, Graphics.TEXT_JUSTIFY_LEFT);
            x += width + dc.getTextWidthInPixels("  ", font);
        }
    }

    //! Like "Hallset from Gløshaugen" over "3  Bus in 4 min"
    private function drawTrip(dc as Dc, trip as Dictionary) as Void {
        var font = Graphics.FONT_GLANCE;
        var lineHeight = dc.getFontHeight(font);
        var top = (dc.getHeight() - 2 * lineHeight) / 2;
        dc.drawText(0, top, font, fit(dc, Stops.text(trip["headline"]), font, dc.getWidth()), Graphics.TEXT_JUSTIFY_LEFT);
        var y = top + lineHeight;
        var x = 0;
        var line = Stops.text(trip["line"]);
        if (line.length() > 0) {
            dc.setColor(Stops.color(trip["bg"], Graphics.COLOR_BLUE), Graphics.COLOR_TRANSPARENT);
            dc.drawText(0, y, font, line, Graphics.TEXT_JUSTIFY_LEFT);
            x = dc.getTextWidthInPixels(line + "  ", font);
        }
        var to = trip["countdownTo"] as Number?;
        var text = to == null ? Stops.text(trip["detail"]) : Stops.text(trip["countdownLabel"]) + " " + Trip.minutesText(to);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, font, fit(dc, text, font, dc.getWidth() - x), Graphics.TEXT_JUSTIFY_LEFT);
    }

    private function fit(dc as Dc, text as String, font as Graphics.FontDefinition, width as Number) as String {
        var result = Graphics.fitTextToArea(text, font, width, dc.getFontHeight(font), true);
        return result == null ? "" : result;
    }
}
