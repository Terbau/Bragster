import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

class MainMenu extends WatchUi.Menu2 {
    function initialize() {
        Menu2.initialize({:title => "Bragster"});
        addItem(new WatchUi.MenuItem("Next bus", "Pinned and nearby", :bus, null));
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
        } else if (Recorder.isRecording()) {
            Nav.openPadel(false);
        } else {
            var menu = new WatchUi.Menu2({:title => "Padel"});
            menu.addItem(new WatchUi.MenuItem("Record activity", "And keep the score", :record, null));
            menu.addItem(new WatchUi.MenuItem("Score only", null, :score, null));
            WatchUi.pushView(menu, new PadelStartDelegate(), WatchUi.SLIDE_LEFT);
        }
    }
}

class PadelStartDelegate extends WatchUi.Menu2InputDelegate {
    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as MenuItem) as Void {
        if (item.getId() == :record) {
            Recorder.start();
        }
        Nav.openPadel(true);
    }
}

//! Moving between the views
module Nav {
    function openPadel(isReplacing as Boolean) as Void {
        var game = new PadelGame();
        var view = new PadelView(game);
        var delegate = new PadelDelegate(game);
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
