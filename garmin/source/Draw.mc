import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! Shared drawing for the full screen views
module Draw {
    const CENTERED = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

    function clear(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
    }

    //! One line, cut off with dots when it's too wide
    function line(dc as Dc, x as Number, y as Number, font as Graphics.FontDefinition, text as String, width as Number, justify as Number) as Void {
        var fitted = Graphics.fitTextToArea(text, font, width, dc.getFontHeight(font), true);
        dc.drawText(x, y, font, fitted == null ? "" : fitted, justify as Graphics.TextJustification);
    }

    //! A title with a longer text under it, in the middle of the screen
    function message(dc as Dc, title as String, text as String) as Void {
        var width = dc.getWidth();
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        line(dc, width / 2, dc.getHeight() * 32 / 100, Graphics.FONT_SMALL, title, width * 80 / 100, CENTERED);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        new WatchUi.TextArea({
            :text => text,
            :color => Graphics.COLOR_LT_GRAY,
            :font => [Graphics.FONT_XTINY],
            :justification => CENTERED,
            :locX => width * 12 / 100,
            :locY => dc.getHeight() * 40 / 100,
            :width => width * 76 / 100,
            :height => dc.getHeight() * 36 / 100
        }).draw(dc);
    }
}
