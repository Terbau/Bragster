import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Lang;
import Toybox.Sensor;

//! Records the padel session as an activity, in place of Garmin's own padel
//! activity, which can't run at the same time as an app
module Recorder {
    var _session as ActivityRecording.Session? = null;

    function isRecording() as Boolean {
        return _session != null;
    }

    function start() as Void {
        if (_session != null) {
            return;
        }
        Sensor.setEnabledSensors([Sensor.SENSOR_HEARTRATE] as Array<Sensor.SensorType>);
        var session = ActivityRecording.createSession({
            :name => "Padel",
            :sport => Activity.SPORT_RACKET,
            :subSport => Activity.SUB_SPORT_PADEL
        });
        session.start();
        _session = session;
    }

    //! Each match is a lap
    function addLap() as Void {
        var session = _session;
        if (session != null) {
            session.addLap();
        }
    }

    function save() as Void {
        var session = _session;
        if (session != null) {
            session.stop();
            session.save();
            close();
        }
    }

    function discard() as Void {
        var session = _session;
        if (session != null) {
            session.stop();
            session.discard();
            close();
        }
    }

    function close() as Void {
        _session = null;
        Sensor.setEnabledSensors([] as Array<Sensor.SensorType>);
    }
}
