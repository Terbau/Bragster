import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Sensor;

//! Your heart rate now, while the padel screens are open or an activity is
//! recorded. It's shown also without recording.
module Pulse {
    function start() as Void {
        Sensor.setEnabledSensors([Sensor.SENSOR_HEARTRATE] as Array<Sensor.SensorType>);
    }

    //! Keeps going for the activity, when there is one
    function stop() as Void {
        if (!Recorder.isRecording()) {
            Sensor.setEnabledSensors([] as Array<Sensor.SensorType>);
        }
    }

    //! At the bottom of the screen, as dashes until it's been measured
    function draw(dc as Dc) as Void {
        var rate = Sensor.getInfo().heartRate;
        var text = rate == null ? "--" : rate.toString();
        var font = Graphics.FONT_XTINY;
        var size = dc.getHeight() * 2 / 100;
        var gap = size * 3 / 4;
        var y = dc.getHeight() * 95 / 100;
        var x = (dc.getWidth() - 2 * size - gap - dc.getTextWidthInPixels(text, font)) / 2;
        drawHeart(dc, x + size, y, size);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x + 2 * size + gap, y, font, text, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    //! `size` is half its width. The font has no heart.
    function drawHeart(dc as Dc, x as Number, y as Number, size as Number) as Void {
        var radius = size * 55 / 100;
        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x - size / 2, y - size / 3, radius);
        dc.fillCircle(x + size / 2, y - size / 3, radius);
        dc.fillPolygon([[x - size, y - size / 12], [x + size, y - size / 12], [x, y + size]] as Array<Graphics.Point2D>);
    }
}
