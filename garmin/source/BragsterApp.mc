import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! The next buses and padel scores, for a watch linked to a Bragster account
(:glance)
class BragsterApp extends Application.AppBase {
    private var _isFromGlance as Boolean = false;
    //! False while only the glance is shown, which has little of the app loaded
    private var _isOpen as Boolean = false;

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state as Dictionary?) as Void {
        if (state != null && state[:launchedFromGlance] == true) {
            _isFromGlance = true;
        }
    }

    (:typecheck(disableGlanceCheck))
    function onStop(state as Dictionary?) as Void {
        if (_isOpen) {
            // An activity isn't lost when the app is closed some other way
            Recorder.save();
        }
    }

    function getGlanceView() as [GlanceView] or [GlanceView, GlanceViewDelegate] or Null {
        return [new BusGlance()];
    }

    (:typecheck(disableGlanceCheck))
    function getInitialView() as [Views] or [Views, InputDelegates] {
        _isOpen = true;
        if (Api.getToken() == null) {
            return [new PairView(), new WatchUi.BehaviorDelegate()];
        }
        if (_isFromGlance) {
            if (Trip.cached() != null) {
                return [new TripView(), new TripDelegate(true)];
            }
            // The glance shows buses, so that's what was tapped
            var stops = new BusStops();
            return [new BusView(stops), new BusDelegate(stops)];
        }
        return [new MainMenu(), new MainMenuDelegate()];
    }
}
