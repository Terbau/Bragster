import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

//! Shows the code that links the watch to an account, until it's been entered
//! in the phone app
class PairView extends WatchUi.View {
    private const POLL_MS = 4000;

    private var _timer as Timer.Timer = new Timer.Timer();
    private var _token as String? = null;
    private var _code as String? = null;
    private var _error as String? = null;
    private var _isSending as Boolean = false;

    function initialize() {
        View.initialize();
    }

    function onShow() as Void {
        _timer.start(method(:onTick), POLL_MS, true);
        onTick();
    }

    function onHide() as Void {
        _timer.stop();
    }

    function onTick() as Void {
        if (_isSending) {
            return;
        }
        _isSending = true;
        if (_token == null) {
            Api.post("/api/watch/pair", {}, null, method(:onCode));
        } else {
            Api.get("/api/watch/pair", _token, method(:onStatus));
        }
    }

    function onCode(code as Number, data as Api.ResponseData) as Void {
        _isSending = false;
        if (code == 200 && data instanceof Dictionary) {
            _token = data["token"] as String;
            _code = data["code"] as String;
            _error = null;
        } else {
            _error = Api.errorText(code);
        }
        WatchUi.requestUpdate();
    }

    function onStatus(code as Number, data as Api.ResponseData) as Void {
        _isSending = false;
        if (code == 200 && data instanceof Dictionary) {
            _error = null;
            if (data["linked"] == true) {
                Application.Storage.setValue(Api.TOKEN_KEY, _token as String);
                WatchUi.switchToView(new MainMenu(), new MainMenuDelegate(), WatchUi.SLIDE_LEFT);
                return;
            }
        } else if (code == 401) {
            // The code has expired, the next tick gets a new one
            _token = null;
            _code = null;
        } else {
            _error = Api.errorText(code);
        }
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        Draw.clear(dc);
        var code = _code;
        var error = _error;
        if (code == null) {
            Draw.message(dc, "Link the watch", error == null ? "Getting a code..." : error);
            return;
        }
        var width = dc.getWidth();
        var height = dc.getHeight();
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 22 / 100, Graphics.FONT_XTINY, "In the phone app:", width * 70 / 100, Draw.CENTERED);
        Draw.line(dc, width / 2, height * 32 / 100, Graphics.FONT_XTINY, "Profile > Garmin watch", width * 84 / 100, Draw.CENTERED);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(width / 2, height * 52 / 100, Graphics.FONT_NUMBER_MEDIUM, code, Draw.CENTERED);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, width / 2, height * 74 / 100, Graphics.FONT_XTINY, error == null ? "Waiting..." : error, width * 76 / 100, Draw.CENTERED);
    }
}
