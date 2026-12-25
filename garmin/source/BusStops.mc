import Toybox.Application;
import Toybox.Lang;
import Toybox.Position;
import Toybox.Time;
import Toybox.WatchUi;

//! The stops to look through, in two tabs: the pinned ones, and the ones
//! around you that aren't. Both have the nearest first.
//!
//! The pinned stops come with their departures. For the others, they're only
//! fetched for the stop on the screen, and for the one after it, so that's
//! there already when you go on to it.
class BusStops {
    private const CACHE_KEY = "stops";
    //! Departures fetched this long ago are fetched again
    private const FRESH_S = 25;
    //! The stops around you are found again after moving this far
    private const MOVED_M = 150;

    private var _isNearby as Boolean = false;
    private var _pinned as Stops.StopList? = null;
    private var _nearby as Stops.StopList? = null;
    private var _pinnedIndex as Number = 0;
    private var _nearbyIndex as Number = 0;

    private var _location as Position.Location?;
    //! Whether it's from the GPS, and not only about where you are
    private var _isExact as Boolean = false;
    //! Where the stops nearby were found from
    private var _nearbyFrom as Position.Location? = null;

    private var _isFetching as Boolean = false;
    //! Asked to fetch while something else was being fetched
    private var _isWaiting as Boolean = false;
    private var _error as String? = null;

    function initialize() {
        _location = Stops.roughLocation();
        var cached = Application.Storage.getValue(CACHE_KEY);
        if (cached instanceof Array) {
            _pinned = Stops.byDistance(cached as Stops.StopList, _location);
        }
    }

    // What to show

    function isNearby() as Boolean {
        return _isNearby;
    }

    //! The stops of the tab, null before they've been fetched
    function getStops() as Stops.StopList? {
        return _isNearby ? _nearby : _pinned;
    }

    function getIndex() as Number {
        return _isNearby ? _nearbyIndex : _pinnedIndex;
    }

    function getStop() as Dictionary? {
        var stops = getStops();
        return stops != null && getIndex() < stops.size() ? stops[getIndex()] : null;
    }

    function getError() as String? {
        return _error;
    }

    function hasLocation() as Boolean {
        return _location != null;
    }

    //! Like "120 m", null until the GPS has found you
    function getDistance() as String? {
        var location = _location;
        var stop = getStop();
        var place = stop == null ? null : Stops.place(stop);
        if (!_isExact || location == null || place == null) {
            return null;
        }
        var metres = Stops.metres(location, place);
        return metres < 1000 ? (metres / 10 * 10) + " m" : (metres / 1000.0).format("%.1f") + " km";
    }

    // Looking through them

    function switchTab() as Void {
        _isNearby = !_isNearby;
        _error = null;
        refresh();
        WatchUi.requestUpdate();
    }

    function move(by as Number) as Void {
        var stops = getStops();
        if (stops == null || stops.size() < 2) {
            return;
        }
        var index = (getIndex() + by + stops.size()) % stops.size();
        if (_isNearby) {
            _nearbyIndex = index;
            refresh();
        } else {
            _pinnedIndex = index;
        }
        WatchUi.requestUpdate();
    }

    //! The order only changes while the nearest is on the screen, so a stop
    //! you've gone on to doesn't move around
    function setLocation(location as Position.Location) as Void {
        _location = location;
        _isExact = true;
        Stops.saveFix(location);
        var pinned = _pinned;
        if (pinned != null && _pinnedIndex == 0) {
            _pinned = Stops.byDistance(pinned, location);
        }
        if (_isNearby && needsNearby()) {
            refresh();
        }
        WatchUi.requestUpdate();
    }

    // Fetching

    //! Fetches what the tab on the screen needs
    function refresh() as Void {
        if (_isFetching) {
            _isWaiting = true;
            return;
        }
        if (!_isNearby) {
            _isFetching = true;
            Api.get("/api/watch/departures", Api.getToken(), method(:onPinned));
        } else if (needsNearby()) {
            _isFetching = true;
            _nearbyFrom = _location;
            var here = (_location as Position.Location).toDegrees();
            Api.post("/api/watch/nearby", {"lat" => here[0].toFloat(), "lon" => here[1].toFloat()}, Api.getToken(), method(:onNearby));
        } else {
            var ids = idsToFetch();
            if (ids.size() > 0) {
                _isFetching = true;
                var path = "/api/watch/departures?stops=" + ids[0];
                if (ids.size() > 1) {
                    path += "," + ids[1];
                }
                Api.get(path, Api.getToken(), method(:onDepartures));
            }
        }
    }

    private function needsNearby() as Boolean {
        var location = _location;
        var from = _nearbyFrom;
        if (location == null) {
            return false;
        }
        return _nearby == null || from == null || (_nearbyIndex == 0 && Stops.metres(from, location) > MOVED_M);
    }

    //! The stop nearby that's on the screen and the one after it, unless
    //! their departures were just fetched
    function idsToFetch() as Array<String> {
        var ids = [] as Array<String>;
        var stops = _nearby;
        if (stops == null) {
            return ids;
        }
        for (var i = 0; i < 2 && i < stops.size(); i++) {
            var stop = stops[(_nearbyIndex + i) % stops.size()];
            var fetchedAt = stop["fetchedAt"];
            if (fetchedAt == null || Time.now().value() - (fetchedAt as Number) > FRESH_S) {
                ids.add(stop["id"] as String);
            }
        }
        return ids;
    }

    function onPinned(code as Number, data as Api.ResponseData) as Void {
        var stops = parse(code, data);
        if (stops != null) {
            Application.Storage.setValue(CACHE_KEY, stops as Application.Storage.ValueType);
            var shown = _pinnedIndex == 0 || _pinned == null ? null : (_pinned as Stops.StopList)[_pinnedIndex]["name"];
            _pinned = Stops.byDistance(stops, _location);
            _pinnedIndex = indexOf(_pinned as Stops.StopList, "name", shown);
        }
        fetched();
    }

    function onNearby(code as Number, data as Api.ResponseData) as Void {
        var stops = parse(code, data);
        if (stops != null) {
            _nearby = stops;
            _nearbyIndex = 0;
            // And then the departures of the first ones
            _isWaiting = true;
        } else {
            _nearbyFrom = null;
        }
        fetched();
    }

    function onDepartures(code as Number, data as Api.ResponseData) as Void {
        var answers = parse(code, data);
        var stops = _nearby;
        if (answers != null && stops != null) {
            for (var i = 0; i < stops.size(); i++) {
                for (var j = 0; j < answers.size(); j++) {
                    if (stops[i]["id"].equals(answers[j]["id"])) {
                        stops[i]["departures"] = answers[j]["departures"];
                        stops[i]["fetchedAt"] = Time.now().value();
                    }
                }
            }
        }
        fetched();
    }

    private function parse(code as Number, data as Api.ResponseData) as Stops.StopList? {
        _isFetching = false;
        if (code == 401) {
            _isWaiting = false;
            Nav.showCode();
            return null;
        }
        var stops = code == 200 ? Stops.parse(data) : null;
        _error = stops == null ? Api.errorText(code) : null;
        return stops;
    }

    private function fetched() as Void {
        // After an error, it's tried again in a while instead
        if (_isWaiting && _error == null) {
            _isWaiting = false;
            refresh();
        }
        _isWaiting = false;
        WatchUi.requestUpdate();
    }

    private function indexOf(stops as Stops.StopList, key as String, value as Object?) as Number {
        for (var i = 0; i < stops.size(); i++) {
            if (value != null && value.equals(stops[i][key])) {
                return i;
            }
        }
        return 0;
    }
}
