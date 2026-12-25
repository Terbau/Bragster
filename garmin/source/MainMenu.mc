import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

class MainMenu extends WatchUi.Menu2 {
    function initialize() {
        Menu2.initialize({:title => "Bragster"});
        addItem(new WatchUi.MenuItem("Next bus", "Pinned and nearby", :bus, null));
        addItem(new WatchUi.MenuItem("My trip", "Followed on the phone", :trip, null));
        addItem(new WatchUi.MenuItem("Padel", "Keep the score", :padel, null));
    }
}

class MainMenuDelegate extends WatchUi.Menu2InputDelegate {
    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as MenuItem) as Void {
        if (item.getId() == :bus) {
            var stops = new BusStops();
            WatchUi.pushView(new BusView(stops), new BusDelegate(stops), WatchUi.SLIDE_LEFT);
        } else if (item.getId() == :trip) {
            WatchUi.pushView(new TripView(), new TripDelegate(false), WatchUi.SLIDE_LEFT);
        } else if (Recorder.isRecording()) {
            Nav.openPadel(new PadelGame(), false);
        } else {
            WatchUi.pushView(new PadelStartMenu(), new PadelStartDelegate(), WatchUi.SLIDE_LEFT);
        }
    }
}

//! How to keep score. Starts at what was picked the last time.
class PadelStartMenu extends WatchUi.Menu2 {
    function initialize() {
        Menu2.initialize({:title => "Padel"});
        addItem(new WatchUi.MenuItem("Final scores", "After each round", :final, null));
        addItem(new WatchUi.MenuItem("Count points", "During the match", :count, null));
        addItem(new WatchUi.ToggleMenuItem("Record activity", null, :record, PadelSettings.isRecordOn(), null));
        setFocus(PadelSettings.isFinalOnly() ? 0 : 1);
    }
}

class PadelStartDelegate extends WatchUi.Menu2InputDelegate {
    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as MenuItem) as Void {
        if (item instanceof WatchUi.ToggleMenuItem) {
            PadelSettings.setRecordOn(item.isEnabled());
            return;
        }
        PadelSettings.setFinalOnly(item.getId() == :final);
        if (PadelSettings.isRecordOn()) {
            Recorder.start();
        }
        Nav.openPadel(new PadelGame(), true);
    }
}

//! What was picked in the menus, kept for the next time
module PadelSettings {
    const FINAL_KEY = "padelFinalOnly";
    const RECORD_KEY = "padelRecord";

    //! Also when nothing has been picked yet
    function isFinalOnly() as Boolean {
        return Application.Storage.getValue(FINAL_KEY) != false;
    }

    function setFinalOnly(isOn as Boolean) as Void {
        Application.Storage.setValue(FINAL_KEY, isOn);
    }

    function isRecordOn() as Boolean {
        return Application.Storage.getValue(RECORD_KEY) == true;
    }

    function setRecordOn(isOn as Boolean) as Void {
        Application.Storage.setValue(RECORD_KEY, isOn);
    }
}

//! Moving between the views
module Nav {
    function openPadel(padel as PadelGame, isReplacing as Boolean) as Void {
        var view = new PadelView(padel) as WatchUi.View;
        var delegate = new PadelDelegate(padel) as WatchUi.BehaviorDelegate;
        if (PadelSettings.isFinalOnly()) {
            var rounds = new PadelRounds(padel);
            var roundsView = new RoundsView(padel, rounds);
            view = roundsView;
            delegate = new RoundsDelegate(padel, rounds, roundsView);
        }
        if (isReplacing) {
            WatchUi.switchToView(view, delegate, WatchUi.SLIDE_LEFT);
        } else {
            WatchUi.pushView(view, delegate, WatchUi.SLIDE_LEFT);
        }
    }

    //! The watch was unlinked in the phone app, so it starts over
    function showCode() as Void {
        Application.Storage.deleteValue(Api.TOKEN_KEY);
        WatchUi.switchToView(new PairView(), new WatchUi.BehaviorDelegate(), WatchUi.SLIDE_IMMEDIATE);
    }
}
