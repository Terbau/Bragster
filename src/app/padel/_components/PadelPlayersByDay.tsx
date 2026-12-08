"use client";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  type PadelPlayerSummary,
  countPadelGamesInMonth,
  getPadelGameMonths,
  getPadelGameTimes,
  getPadelPlayersInMonth,
  getPadelPlayersOnDay,
} from "@/utils/padelStats";
import { cn } from "@/utils/utils";
import {
  addDays,
  format,
  isSameDay,
  isValid,
  isYesterday,
  parse,
  startOfDay,
} from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PadelPlayersTable } from "./PadelPlayersTable";
import {
  currentLocalMonth,
  formatPadelMonth,
  isValidPadelMonth,
  shiftPadelMonth,
} from "./padelFormat";

/** The day in the URL, like `2026-11-02` */
const DAY_PARAM = "day";
const DAY_FORMAT = "yyyy-MM-dd";
/** The month in the URL, like `2026-11` */
const MONTH_PARAM = "month";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

type ViewMode = "day" | "month";

const parseDay = (value: string | null) => {
  if (!value) return null;
  const day = parse(value, DAY_FORMAT, new Date());
  return isValid(day) ? day : null;
};

const dayLabel = (day: Date, today: Date) => {
  if (isSameDay(day, today)) return "Today";
  if (isYesterday(day)) return "Yesterday";
  return format(
    day,
    day.getFullYear() === today.getFullYear() ? "EEE, MMM d" : "MMM d, yyyy",
  );
};

/** A dot under the days with games, white on the selected day */
const playedDayClass =
  "relative font-semibold text-foreground after:absolute after:bottom-1 after:left-1/2 after:h-1 after:w-1 after:-translate-x-1/2 after:rounded-full after:bg-primary aria-selected:text-primary-foreground aria-selected:after:bg-primary-foreground";
const quietDayClass =
  "text-muted-foreground aria-selected:text-primary-foreground";

/**
 * The players list, either as it was at the end of a chosen day (with that
 * day's rating change) or for a chosen calendar month (with monthly stats and
 * rating change). Days are in the browser's time zone, so the changes only
 * show once mounted. The chosen day or month is kept in the URL, so it's
 * still selected when coming back from a player.
 */
export const PadelPlayersByDay = ({
  players,
  basePath,
  highlightKey,
}: {
  players: PadelPlayerSummary[];
  basePath: string;
  highlightKey?: string;
}) => {
  const [isMounted, setIsMounted] = useState(false);
  const [mode, setMode] = useState<ViewMode>("day");
  /** Null for today, which moves on at midnight */
  const [pickedDay, setPickedDay] = useState<Date | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);

  const gameTimes = useMemo(() => getPadelGameTimes(players), [players]);
  const gameMonths = useMemo(() => getPadelGameMonths(players), [players]);
  const gameMonthSet = useMemo(() => new Set(gameMonths), [gameMonths]);
  const gameDays = useMemo(() => {
    const days: Date[] = [];
    for (const time of gameTimes) {
      const day = startOfDay(time);
      if (!days.some((d) => isSameDay(d, day))) days.push(day);
    }
    return days;
  }, [gameTimes]);

  useEffect(() => {
    setIsMounted(true);
    const params = new URLSearchParams(window.location.search);
    const monthParam = params.get(MONTH_PARAM);
    if (isValidPadelMonth(monthParam)) {
      setMode("month");
      setPickedMonth(monthParam);
    } else {
      setPickedDay(parseDay(params.get(DAY_PARAM)));
    }
  }, []);

  // Read on every render, so a page left open past midnight moves on
  const now = new Date();
  const today = startOfDay(now);
  const firstDay = gameDays[0] ?? today;
  const day =
    pickedDay === null || pickedDay >= today
      ? today
      : pickedDay < firstDay
        ? firstDay
        : pickedDay;
  const isToday = isSameDay(day, today);
  const dayEnd = addDays(day, 1);

  const thisMonth = currentLocalMonth(now);
  const firstMonth = gameMonths[0] ?? thisMonth;
  const latestGameMonth = gameMonths[gameMonths.length - 1] ?? thisMonth;
  const maxMonth = latestGameMonth > thisMonth ? latestGameMonth : thisMonth;
  const rawMonth = pickedMonth ?? latestGameMonth;
  const month =
    rawMonth < firstMonth
      ? firstMonth
      : rawMonth > maxMonth
        ? maxMonth
        : rawMonth;
  const isThisMonth = month === thisMonth;

  // `day` is a new date on every render, so the memo goes by its time
  const dayTime = day.getTime();
  const rows = useMemo(() => {
    if (!isMounted) {
      return players.map((player) => ({ ...player, change: null }));
    }
    if (mode === "month") {
      return getPadelPlayersInMonth(players, month);
    }
    return getPadelPlayersOnDay(
      players,
      new Date(dayTime),
      addDays(new Date(dayTime), 1),
    );
  }, [isMounted, mode, players, dayTime, month]);

  const gamesOnDay = gameTimes.filter(
    (time) => time >= day && time < dayEnd,
  ).length;
  const gamesInMonth = useMemo(
    () => countPadelGamesInMonth(players, month),
    [players, month],
  );

  const updateUrl = (next: { day?: string | null; month?: string | null }) => {
    const url = new URL(window.location.href);
    url.searchParams.delete(DAY_PARAM);
    url.searchParams.delete(MONTH_PARAM);
    if (next.day) url.searchParams.set(DAY_PARAM, next.day);
    if (next.month) url.searchParams.set(MONTH_PARAM, next.month);
    window.history.replaceState(window.history.state, "", url);
  };

  const selectMode = (nextMode: ViewMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (nextMode === "month") {
      const target = pickedMonth ?? latestGameMonth;
      setPickedMonth(target);
      updateUrl({ month: target });
    } else {
      updateUrl({ day: pickedDay ? format(pickedDay, DAY_FORMAT) : null });
    }
  };

  const selectDay = (next: Date) => {
    const isNextToday = next >= today;
    setPickedDay(isNextToday ? null : startOfDay(next));
    setIsCalendarOpen(false);
    updateUrl({ day: isNextToday ? null : format(next, DAY_FORMAT) });
  };

  const selectMonth = (next: string) => {
    const clamped =
      next < firstMonth ? firstMonth : next > maxMonth ? maxMonth : next;
    setPickedMonth(clamped);
    setIsMonthPickerOpen(false);
    updateUrl({ month: clamped });
  };

  const dayButtonLabel = isMounted ? dayLabel(day, today) : "Today";
  const monthButtonLabel = formatPadelMonth(month);

  const note = !isMounted
    ? "\u00a0"
    : mode === "month"
      ? gamesInMonth === 0
        ? `No games in ${monthButtonLabel}.`
        : `${gamesInMonth} ${gamesInMonth === 1 ? "game" : "games"} in ${monthButtonLabel}. Stats and rating changes are for this month.`
      : gamesOnDay === 0
        ? `No games ${isToday ? "today" : "this day"}, so no ratings changed.`
        : `${gamesOnDay} ${gamesOnDay === 1 ? "game" : "games"} ${isToday ? "today" : "this day"}. ${
            isToday
              ? "The change in rating is since the start of the day."
              : "Ratings are from the end of the day, with the change during it."
          }`;

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Stats period"
            className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "day"}
              disabled={!isMounted}
              onClick={() => selectMode("day")}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                mode === "day"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              All time
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "month"}
              disabled={!isMounted}
              onClick={() => selectMode("month")}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                mode === "month"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Monthly
            </button>
          </div>

          {mode === "day" ? (
            <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="Previous day"
                disabled={!isMounted || day <= firstDay}
                onClick={() => selectDay(addDays(day, -1))}
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Popover open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="flex-1 sm:flex-none sm:w-48 gap-2"
                    disabled={!isMounted}
                    aria-label={`Choose a day, ${dayButtonLabel} is shown`}
                  >
                    <CalendarDays className="w-4 h-4 text-muted-foreground" />
                    {dayButtonLabel}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="end">
                  <Calendar
                    mode="single"
                    selected={day}
                    defaultMonth={day}
                    fromDate={firstDay}
                    toDate={today}
                    weekStartsOn={1}
                    modifiers={{
                      played: gameDays,
                      quiet: (date: Date) =>
                        !gameDays.some((gameDay) => isSameDay(gameDay, date)),
                    }}
                    modifiersClassNames={{
                      played: playedDayClass,
                      quiet: quietDayClass,
                    }}
                    onSelect={(next) => next && selectDay(next)}
                  />
                  <div className="flex items-center justify-between gap-4 border-t border-border px-3 py-2">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      Days with games
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      disabled={isToday}
                      onClick={() => selectDay(today)}
                    >
                      Today
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="Next day"
                disabled={!isMounted || isToday}
                onClick={() => selectDay(addDays(day, 1))}
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="Previous month"
                disabled={!isMounted || month <= firstMonth}
                onClick={() => selectMonth(shiftPadelMonth(month, -1))}
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Popover
                open={isMonthPickerOpen}
                onOpenChange={setIsMonthPickerOpen}
              >
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="flex-1 sm:flex-none sm:w-48 gap-2"
                    disabled={!isMounted}
                    aria-label={`Choose a month, ${monthButtonLabel} is shown`}
                  >
                    <CalendarDays className="w-4 h-4 text-muted-foreground" />
                    {monthButtonLabel}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 p-3" align="end">
                  <MonthGrid
                    selected={month}
                    firstMonth={firstMonth}
                    maxMonth={maxMonth}
                    thisMonth={thisMonth}
                    gameMonths={gameMonthSet}
                    onSelect={selectMonth}
                  />
                </PopoverContent>
              </Popover>
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="Next month"
                disabled={!isMounted || month >= maxMonth}
                onClick={() => selectMonth(shiftPadelMonth(month, 1))}
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground">
          No games played in {monthButtonLabel}.
        </div>
      ) : (
        <PadelPlayersTable
          players={rows}
          basePath={basePath}
          highlightKey={highlightKey}
          month={mode === "month" ? month : null}
          changeTitle={
            mode === "month"
              ? isThisMonth
                ? "Change in rating this month"
                : `Change in ${monthButtonLabel}`
              : isToday
                ? "Change in rating today"
                : `Change on ${dayButtonLabel}`
          }
        />
      )}
    </div>
  );
};

const MonthGrid = ({
  selected,
  firstMonth,
  maxMonth,
  thisMonth,
  gameMonths,
  onSelect,
}: {
  selected: string;
  firstMonth: string;
  maxMonth: string;
  thisMonth: string;
  gameMonths: Set<string>;
  onSelect: (month: string) => void;
}) => {
  const firstYear = Number(firstMonth.slice(0, 4));
  const maxYear = Number(maxMonth.slice(0, 4));
  const [year, setYear] = useState(() => Number(selected.slice(0, 4)));

  useEffect(() => {
    setYear(Number(selected.slice(0, 4)));
  }, [selected]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label="Previous year"
          disabled={year <= firstYear}
          onClick={() => setYear((y) => y - 1)}
        >
          <ChevronLeft className="w-4 h-4" />
        </Button>
        <span className="text-sm font-medium tabular-nums">{year}</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label="Next year"
          disabled={year >= maxYear}
          onClick={() => setYear((y) => y + 1)}
        >
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-1">
        {MONTH_NAMES.map((label, index) => {
          const key = `${year}-${String(index + 1).padStart(2, "0")}`;
          const isSelected = key === selected;
          const isPlayed = gameMonths.has(key);
          const isDisabled = key < firstMonth || key > maxMonth;
          return (
            <button
              key={key}
              type="button"
              disabled={isDisabled}
              onClick={() => onSelect(key)}
              className={cn(
                "relative flex flex-col items-center justify-center rounded-md py-2 text-xs transition-colors",
                isSelected
                  ? "bg-primary text-primary-foreground font-semibold"
                  : isPlayed
                    ? "font-semibold text-foreground hover:bg-accent"
                    : "text-muted-foreground hover:bg-accent",
                isDisabled && "opacity-30 pointer-events-none",
              )}
            >
              <span>{label}</span>
              <span
                className={cn(
                  "mt-0.5 h-1 w-1 rounded-full",
                  !isPlayed
                    ? "bg-transparent"
                    : isSelected
                      ? "bg-primary-foreground"
                      : "bg-primary",
                )}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          Months with games
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          disabled={selected === thisMonth || thisMonth < firstMonth}
          onClick={() => onSelect(thisMonth)}
        >
          This month
        </Button>
      </div>
    </div>
  );
};
