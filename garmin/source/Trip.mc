import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;

//! The trip followed in the phone app: what to do now, like which stop to walk
//! to or when to get off. The phone works it out, see src/utils/watchTrip.ts in
//! the website for what's in it.
(:glance)
module Trip {
    const CACHE_KEY = "trip";
    //! One the glance got a while ago can be over by now
    const CACHED_S = 600;
    //! The phone sends it every minute, so after this something is wrong
    const STALE_S = 180;

    //! The trip in an answer from the website, null when there's none. It's kept
    //! for the glance, and for opening the app from it.
    function receive(data as Api.ResponseData) as Dictionary? {
        var trip = data instanceof Dictionary ? data["trip"] : null;
        if (trip instanceof Dictionary) {
            Application.Storage.setValue(CACHE_KEY, trip as Application.Storage.ValueType);
            return trip as Dictionary;
        }
        Application.Storage.deleteValue(CACHE_KEY);
        return null;
    }

    function cached() as Dictionary? {
        var trip = Application.Storage.getValue(CACHE_KEY);
        return trip instanceof Dictionary && secondsSince(trip) < CACHED_S ? trip as Dictionary : null;
    }

    function secondsSince(trip as Dictionary) as Number {
        return Time.now().value() - (trip["at"] as Number);
    }

    //! Like "4 min", for where it isn't drawn again every second
    function minutesText(to as Number) as String {
        var minutes = (to - Time.now().value()) / 60;
        if (minutes < 1) {
            return "<1 min";
        }
        return minutes < 60 ? minutes + " min" : (minutes / 60) + " h " + (minutes % 60) + " min";
    }

    //! Like "4:05", and 0:00 once it's past
    function countdownText(to as Number) as String {
        var left = to - Time.now().value();
        if (left < 0) {
            left = 0;
        }
        var minutes = left / 60;
        var seconds = (left % 60).format("%02d");
        if (minutes < 60) {
            return minutes + ":" + seconds;
        }
        return (minutes / 60) + ":" + (minutes % 60).format("%02d") + ":" + seconds;
    }

    //! How much of the progress bar is filled, from 0 to 1. Null without one.
    function progress(trip as Dictionary) as Float? {
        var start = trip["progressStart"] as Number?;
        var end = trip["progressEnd"] as Number?;
        if (start == null || end == null || end <= start) {
            return null;
        }
        var part = (Time.now().value() - start).toFloat() / (end - start);
        return part < 0 ? 0.0 : (part > 1 ? 1.0 : part);
    }
}
