import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.PersistedContent;

//! The watch part of the Bragster API, see src/app/api/watch in the website.
//! Requests go through the phone, so they need it nearby.
(:glance)
module Api {
    //! For the simulator, this can be a local server. A watch needs HTTPS.
    const BASE_URL = "https://bragster.vercel.app";

    //! Where the token is kept once the watch is linked
    const TOKEN_KEY = "token";

    typedef ResponseData as Dictionary or String or PersistedContent.Iterator or Null;
    typedef Callback as Method(code as Number, data as ResponseData) as Void;

    function getToken() as String? {
        var token = Application.Storage.getValue(TOKEN_KEY);
        return token instanceof String ? token : null;
    }

    function get(path as String, token as String?, callback as Callback) as Void {
        send(path, Communications.HTTP_REQUEST_METHOD_GET, null, token, callback);
    }

    function post(path as String, body as Dictionary<Object, Object>, token as String?, callback as Callback) as Void {
        send(path, Communications.HTTP_REQUEST_METHOD_POST, body, token, callback);
    }

    function send(path as String, httpMethod as Communications.HttpRequestMethod, body as Dictionary<Object, Object>?, token as String?, callback as Callback) as Void {
        var headers = {} as Dictionary;
        if (body != null) {
            headers["Content-Type"] = Communications.REQUEST_CONTENT_TYPE_JSON;
        }
        if (token != null) {
            headers["Authorization"] = "Bearer " + token;
        }
        Communications.makeWebRequest(BASE_URL + path, body, {
            :method => httpMethod,
            :headers => headers,
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        }, callback);
    }

    //! What went wrong, short enough for the watch
    function errorText(code as Number) as String {
        if (code == Communications.BLE_CONNECTION_UNAVAILABLE) {
            return "Phone not connected";
        }
        // A 404 is from the phone when it has no internet, as the paths are right
        if (code < 0 || code == 404) {
            return "No connection";
        }
        return "Something went wrong (" + code + ")";
    }
}
