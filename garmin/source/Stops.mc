import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Position;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Weather;

//! The pinned stops and their departures, as the server sends them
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

    //! The nearest stop first. The others stay in the order they're pinned.
    //! Where you are stays on the watch.
    function nearestFirst(stops as StopList, location as Position.Location?) as StopList {
        if (location == null || stops.size() < 2) {
            return stops;
        }
        var here = location.toDegrees();
        var nearest = -1;
        var shortest = 0.0d;
        for (var i = 0; i < stops.size(); i++) {
            var lat = stops[i]["lat"];
            var lon = stops[i]["lon"];
            if (!(lat instanceof Float || lat instanceof Double) || !(lon instanceof Float || lon instanceof Double)) {
                continue;
            }
            // Flat is near enough within a city
            var dy = (lat as Double) - here[0];
            var dx = ((lon as Double) - here[1]) * Math.cos(Math.toRadians(here[0]));
            var distance = dx * dx + dy * dy;
            if (nearest == -1 || distance < shortest) {
                nearest = i;
                shortest = distance;
            }
        }
        if (nearest <= 0) {
            return stops;
        }
        var result = [stops[nearest]] as StopList;
        for (var i = 0; i < stops.size(); i++) {
            if (i != nearest) {
                result.add(stops[i]);
            }
        }
        return result;
    }

    //! About where you are, from the weather the phone last sent. It doesn't
    //! turn on the GPS, so it's cheap enough for the glance.
    function roughLocation() as Position.Location? {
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
        var time = Gregorian.info(new Time.Moment(at), Time.FORMAT_SHORT);
        return Lang.format("$1$:$2$", [
            (time.hour as Number).format("%02d"),
            time.min.format("%02d")
        ]);
    }

    function text(value as Object?) as String {
        return value == null ? "" : value.toString();
    }
}
