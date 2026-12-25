import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

//! What the padel screens have in common
module PadelDraw {
    //! When there's no match to show: loading, no game, or the final result
    function noMatch(dc as Dc, padel as PadelGame) as Void {
        var game = padel.getGame();
        if (game == null) {
            var notice = padel.getNotice();
            if (notice != null) {
                Draw.message(dc, "Padel", notice);
            } else if (padel.isLoaded()) {
                Draw.message(dc, "No game now", "Start one in the Bragster app, and it shows up here");
            } else {
                Draw.message(dc, "Padel", "Loading...");
            }
        } else if (game["finished"] instanceof Dictionary) {
            var result = game["finished"] as Dictionary;
            var text = Stops.text(result["points"]) + " points";
            if (result["rank"] != null) {
                text += "\nYou came number " + Stops.text(result["rank"]);
            }
            Draw.message(dc, Stops.text(result["winner"]) + " won", text);
        } else {
            Draw.message(dc, "Well played", padel.getUnsentCount() > 0
                ? "The score is sent when the phone is connected"
                : "Waiting for the next round");
        }
    }

    //! The text at the top, or what just happened instead
    function header(dc as Dc, padel as PadelGame, text as String) as Void {
        var notice = padel.getNotice();
        dc.setColor(notice == null ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        Draw.line(dc, dc.getWidth() / 2, dc.getHeight() * 12 / 100, Graphics.FONT_XTINY, notice == null ? text : notice, dc.getWidth() * 58 / 100, Draw.CENTERED);
    }

    //! The teams on their sides of the net, with big points
    function teams(dc as Dc, match as Dictionary, top as Number, bottom as Number) as Void {
        var center = dc.getWidth() / 2;
        var height = dc.getHeight();
        var width = dc.getWidth() * 78 / 100;
        var font = Graphics.FONT_XTINY;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(center, height * 21 / 100, font, names(dc, match["top"], font, width), Draw.CENTERED);
        dc.drawText(center, height * 36 / 100, Graphics.FONT_NUMBER_MEDIUM, top.toString(), Draw.CENTERED);
        // Your own team stands out
        dc.setColor(match["mine"] == true ? Graphics.COLOR_GREEN : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(center, height * 65 / 100, Graphics.FONT_NUMBER_MEDIUM, bottom.toString(), Draw.CENTERED);
        dc.drawText(center, height * 80 / 100, font, names(dc, match["bottom"], font, width), Draw.CENTERED);
    }

    function net(dc as Dc) as Void {
        var width = dc.getWidth();
        dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(3);
        dc.drawLine(width * 12 / 100, dc.getHeight() / 2, width * 88 / 100, dc.getHeight() / 2);
    }

    //! The time now, at the very top. An app hides the watch's own clock.
    function clock(dc as Dc) as Void {
        var time = System.getClockTime();
        var hour = time.hour;
        if (!System.getDeviceSettings().is24Hour) {
            hour = hour % 12 == 0 ? 12 : hour % 12;
        }
        var text = hour.format("%02d") + ":" + time.min.format("%02d");
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(dc.getWidth() / 2, dc.getHeight() * 5 / 100, Graphics.FONT_XTINY, text, Draw.CENTERED);
    }

    //! The time and your heart rate, with a red dot by the time while an
    //! activity is recorded
    function status(dc as Dc) as Void {
        clock(dc);
        Pulse.draw(dc);
        if (Recorder.isRecording()) {
            dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(dc.getWidth() * 38 / 100, dc.getHeight() * 5 / 100, 5);
        }
    }

    //! Like "Ann / Kristoffer". When it's too wide, the longest name is cut, so
    //! you can still tell who both are.
    function names(dc as Dc, team as Object?, font as Graphics.FontDefinition, width as Number) as String {
        if (!(team instanceof Array)) {
            return "";
        }
        var parts = [] as Array<String>;
        for (var i = 0; i < team.size(); i++) {
            parts.add(Stops.text(team[i]));
        }
        var text = join(parts);
        while (dc.getTextWidthInPixels(text, font) > width) {
            var longest = 0;
            for (var i = 1; i < parts.size(); i++) {
                if (parts[i].length() > parts[longest].length()) {
                    longest = i;
                }
            }
            var name = parts[longest];
            // Without the dot from last time, and one letter less
            var end = name.length() - (name.substring(name.length() - 1, name.length()).equals(".") ? 2 : 1);
            if (end < 1) {
                break;
            }
            parts[longest] = name.substring(0, end) + ".";
            text = join(parts);
        }
        return text;
    }

    function join(parts as Array<String>) as String {
        var text = "";
        for (var i = 0; i < parts.size(); i++) {
            text += (i > 0 ? " / " : "") + parts[i];
        }
        return text;
    }
}
