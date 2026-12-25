import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Position;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Weather;

//! Stops and their departures, as the server sends them
(:glance)
module Stops {
    typedef StopList as Array<Dictionary>;

    //! Null when the answer isn't what it should be
    function parse(data as Api.ResponseData) as StopList? {
        if (data instanceof Dictionary && data["stops"] instanceof Array) {
            return data["stops"] as StopList;
        }
        return null;
    }

    //! Where a stop is, null when Entur doesn't know
    function place(stop as Dictionary) as Position.Location? {
        var lat = stop["lat"];
        var lon = stop["lon"];
        if (!(lat instanceof Float || lat instanceof Double) || !(lon instanceof Float || lon instanceof Double)) {
            return null;
        }
        return new Position.Location({:latitude => lat, :longitude => lon, :format => :degrees});
    }

    //! Metres between two places. Flat is near enough within a city.
    function metres(a as Position.Location, b as Position.Location) as Number {
        var from = a.toDegrees();
        var to = b.toDegrees();
        var dy = to[0] - from[0];
        var dx = (to[1] - from[1]) * Math.cos(Math.toRadians(from[0]));
        return (Math.sqrt(dx * dx + dy * dy) * 111195).toNumber();
    }

    //! The nearest stop first. The ones that aren't known where are, are last.
    function byDistance(stops as StopList, location as Position.Location?) as StopList {
        if (location == null) {
            return stops;
        }
        var result = [] as StopList;
        var distances = [] as Array<Number>;
        for (var i = 0; i < stops.size(); i++) {
            var there = place(stops[i]);
            var distance = there == null ? 0x7fffffff : metres(location, there);
            // Stops as far away stay in the order they're pinned
            var at = result.size();
            while (at > 0 && distances[at - 1] > distance) {
                at--;
            }
            result = (result.slice(0, at) as StopList).add(stops[i]).addAll(result.slice(at, null)) as StopList;
            distances = (distances.slice(0, at) as Array<Number>).add(distance).addAll(distances.slice(at, null)) as Array<Number>;
        }
        return result;
    }

    const FIX_KEY = "fix";

    //! Keeps where the GPS found you, for the glance and the next time
    function saveFix(location as Position.Location) as Void {
        var here = location.toDegrees();
        var fix = [here[0].toFloat(), here[1].toFloat(), Time.now().value()];
        Application.Storage.setValue(FIX_KEY, fix as Application.Storage.ValueType);
    }

    //! Where the GPS found you, if that was less than `seconds` ago
    function lastFix(seconds as Number) as Position.Location? {
        var fix = Application.Storage.getValue(FIX_KEY);
        if (!(fix instanceof Array) || Time.now().value() - (fix[2] as Number) > seconds) {
            return null;
        }
        return new Position.Location({:latitude => fix[0] as Float, :longitude => fix[1] as Float, :format => :degrees});
    }

    //! About where you are without turning on the GPS, so it's cheap enough
    //! for the glance: a recent fix, or the weather the phone last sent
    function roughLocation() as Position.Location? {
        var fix = lastFix(300);
        if (fix != null) {
            return fix;
        }
        var weather = Weather.getCurrentConditions();
        return weather == null ? null : weather.observationLocationPosition;
    }

    //! The departures that haven't left yet
    function upcoming(stop as Dictionary) as Array<Dictionary> {
        var departures = stop["departures"];
        var result = [] as Array<Dictionary>;
        if (departures instanceof Array) {
            var now = Time.now().value();
            for (var i = 0; i < departures.size(); i++) {
                var departure = departures[i] as Dictionary;
                if ((departure["at"] as Number) > now - 20) {
                    result.add(departure);
                }
            }
        }
        return result;
    }

    //! Like "now", "4 min" or, more than an hour ahead, "06:29"
    function whenText(at as Number) as String {
        var minutes = (at - Time.now().value()) / 60;
        if (minutes < 1) {
            return "now";
        }
        if (minutes < 60) {
            return minutes + " min";
        }
        return clockText(at);
    }

    //! Like "14:32"
    function clockText(at as Number) as String {
        var time = Gregorian.info(new Time.Moment(at), Time.FORMAT_SHORT);
        return Lang.format("$1$:$2$", [
            (time.hour as Number).format("%02d"),
            time.min.format("%02d")
        ]);
    }

    //! A colour from the server, or another when it's missing
    function color(value as Object?, other as Number) as Number {
        return value instanceof Number ? value : other;
    }

    function text(value as Object?) as String {
        return value == null ? "" : value.toString();
    }
}
