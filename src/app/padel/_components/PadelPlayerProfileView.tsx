"use client";

import { BackArrow } from "@/components/BackArrow/BackArrow";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatDate } from "@/utils/date";
import { padelFormatLabel } from "@/utils/padel";
import {
  type PadelMatchOutcome,
  type PadelPlayerProfile,
  type PadelPlayerRelation,
  getPadelRatingPoints,
  padelMonthKey,
} from "@/utils/padelStats";
import { cn } from "@/utils/utils";
import { CalendarDays, ChevronLeft, ChevronRight, Trophy } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { PadelRatingChart } from "./PadelRatingChart";
import { RatingChange } from "./RatingChange";
import {
  changeClass,
  differencePerMatch,
  formatPadelMonth,
  isValidPadelMonth,
  ordinal,
  percent,
  playerHref,
  pointShare,
  signed,
} from "./padelFormat";

const MONTH_PARAM = "month";

/**
 * A player's rating and stats, all time or by calendar month. `basePath` is
 * where the players list is, so links to other players stay on the same
 * (private or shared) pages. `isPublic` leaves out links to the space's games.
 */
export const PadelPlayerProfileView = ({
  profile,
  basePath,
  isPublic = false,
}: {
  profile: PadelPlayerProfile;
  basePath: string;
  isPublic?: boolean;
}) => {
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [isMonthMenuOpen, setIsMonthMenuOpen] = useState(false);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get(MONTH_PARAM);
    if (
      isValidPadelMonth(param) &&
      profile.months.some((m) => m.month === param)
    ) {
      setSelectedMonth(param);
    }
  }, [profile.months]);

  const selectMonth = (next: string | null) => {
    setSelectedMonth(next);
    setIsMonthMenuOpen(false);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set(MONTH_PARAM, next);
    else url.searchParams.delete(MONTH_PARAM);
    window.history.replaceState(window.history.state, "", url);
  };

  const monthIndex = selectedMonth
    ? profile.months.findIndex((m) => m.month === selectedMonth)
    : -1;
  const monthStats = monthIndex >= 0 ? profile.months[monthIndex] : null;
  const activeMonth = monthStats?.month ?? null;
  const active = monthStats ?? profile;

  const activeHistory = useMemo(
    () =>
      activeMonth
        ? profile.history.filter(
            (game) => padelMonthKey(game.createdAt) === activeMonth,
          )
        : profile.history,
    [profile.history, activeMonth],
  );

  const monthLabel = activeMonth ? formatPadelMonth(activeMonth) : null;
  const backHref = activeMonth
    ? `${basePath}?${MONTH_PARAM}=${encodeURIComponent(activeMonth)}`
    : basePath;

  return (
    <div className="max-w-3xl w-full mx-auto px-6 py-10 space-y-10">
      <div className="space-y-4">
        <BackArrow href={backHref} label="All players" />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {profile.name}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {ordinal(active.ratingRank)} of {active.playerCount} by rating
              {monthLabel ? ` in ${monthLabel}` : ""} · Last played{" "}
              {formatDate(new Date(active.lastPlayedAt))}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">Rating</p>
            <p className="text-5xl font-semibold tracking-tight">
              {active.rating}
            </p>
            {monthStats && monthLabel ? (
              <p
                className={cn("text-sm", changeClass(monthStats.ratingChange))}
              >
                {signed(monthStats.ratingChange)}{" "}
                <span className="text-muted-foreground">in {monthLabel}</span>
              </p>
            ) : (
              <RatingChange
                rating={profile.rating}
                history={profile.history.map((game) => ({
                  createdAt: game.createdAt,
                  ratingBefore: game.ratingBefore,
                  ratingChange: game.ratingChange,
                }))}
              />
            )}
          </div>
        </div>

        {profile.months.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div
              role="tablist"
              aria-label="Stats period"
              className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeMonth === null}
                onClick={() => selectMonth(null)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  activeMonth === null
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                All time
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMonth !== null}
                onClick={() =>
                  selectMonth(activeMonth ?? profile.months[0].month)
                }
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  activeMonth !== null
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Monthly
              </button>
            </div>

            {monthStats && monthLabel && (
              <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Previous month"
                  disabled={monthIndex >= profile.months.length - 1}
                  onClick={() =>
                    selectMonth(profile.months[monthIndex + 1].month)
                  }
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Popover
                  open={isMonthMenuOpen}
                  onOpenChange={setIsMonthMenuOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className="flex-1 sm:flex-none sm:w-48 gap-2"
                      aria-label={`Choose a month, ${monthLabel} is shown`}
                    >
                      <CalendarDays className="w-4 h-4 text-muted-foreground" />
                      {monthLabel}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-56 p-1.5" align="end">
                    <ul className="max-h-64 overflow-y-auto space-y-0.5">
                      {profile.months.map((m) => (
                        <li key={m.month}>
                          <button
                            type="button"
                            onClick={() => selectMonth(m.month)}
                            className={cn(
                              "w-full flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm transition-colors",
                              m.month === activeMonth
                                ? "bg-primary text-primary-foreground font-medium"
                                : "hover:bg-accent",
                            )}
                          >
                            <span>{formatPadelMonth(m.month)}</span>
                            <span
                              className={cn(
                                "text-xs tabular-nums",
                                m.month === activeMonth
                                  ? "text-primary-foreground/80"
                                  : "text-muted-foreground",
                              )}
                            >
                              {m.games} {m.games === 1 ? "game" : "games"}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </PopoverContent>
                </Popover>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Next month"
                  disabled={monthIndex <= 0}
                  onClick={() =>
                    selectMonth(profile.months[monthIndex - 1].month)
                  }
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile
          label="Games"
          value={active.games}
          detail={`${active.gamesWon} won`}
        />
        <StatTile
          label="Matches"
          value={active.matches}
          detail={`${active.wins} W · ${active.draws} D · ${active.losses} L`}
        />
        <StatTile
          label="Matches won"
          value={percent(active.wins, active.matches)}
        />
        <StatTile
          label="Points won"
          value={pointShare(active)}
          detail={`${differencePerMatch(active)} per match`}
        />
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-semibold">Rating over time</h2>
          <p className="text-xs text-muted-foreground">
            {monthLabel ? `In ${monthLabel}` : "After each game"}
          </p>
        </div>
        <PadelRatingChart
          key={activeMonth ?? "all"}
          points={getPadelRatingPoints({
            rating: active.rating,
            history: activeHistory,
          })}
        />
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-semibold">Form</h2>
          <p className="text-xs text-muted-foreground">
            Last {active.form.length} matches, newest first
          </p>
        </div>
        <FormStrip form={active.form} />
      </section>

      {(active.bestPartner ||
        active.toughestOpponent ||
        active.favouriteOpponent) && (
        <section className="grid sm:grid-cols-3 gap-3">
          {active.bestPartner && (
            <Highlight
              basePath={basePath}
              month={activeMonth}
              label="Best partner"
              relation={active.bestPartner}
              detail="together"
            />
          )}
          {active.favouriteOpponent && (
            <Highlight
              basePath={basePath}
              month={activeMonth}
              label="Favourite opponent"
              relation={active.favouriteOpponent}
              detail="against"
            />
          )}
          {active.toughestOpponent && (
            <Highlight
              basePath={basePath}
              month={activeMonth}
              label="Toughest opponent"
              relation={active.toughestOpponent}
              detail="against"
            />
          )}
        </section>
      )}

      <section className="grid md:grid-cols-2 gap-8">
        <RelationTable
          title="Partners"
          relations={active.partners}
          basePath={basePath}
          month={activeMonth}
        />
        <RelationTable
          title="Opponents"
          relations={active.opponents}
          basePath={basePath}
          month={activeMonth}
        />
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Games</h2>
        <ul className="rounded-xl border border-border bg-card divide-y divide-border">
          {activeHistory.map((game) => (
            <li key={game.gameId}>
              <MaybeLink
                href={isPublic ? null : `/padel/${game.gameId}`}
                className="flex items-center gap-4 px-4 py-3"
              >
                <div className="w-9 shrink-0 text-center">
                  {game.isFinished && game.rank === 1 ? (
                    <Trophy
                      className="w-5 h-5 mx-auto text-amber-500"
                      aria-label="Won"
                    />
                  ) : (
                    <span className="text-sm font-semibold">
                      {ordinal(game.rank)}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{game.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(new Date(game.createdAt))} ·{" "}
                    {padelFormatLabel(game.format)} · {ordinal(game.rank)} of{" "}
                    {game.playerCount}
                    {game.isFinished ? "" : " so far"} · {game.total} points
                  </p>
                </div>
                <span
                  className={cn(
                    "text-sm tabular-nums",
                    changeClass(game.ratingChange),
                  )}
                  title="Change in rating"
                >
                  {signed(game.ratingChange)}
                </span>
              </MaybeLink>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};

/** A link, or the same without one */
const MaybeLink = ({
  href,
  className,
  children,
}: {
  href: string | null;
  className: string;
  children: ReactNode;
}) =>
  href ? (
    <Link
      href={href}
      className={cn(className, "hover:bg-accent/50 transition-colors")}
    >
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );

const StatTile = ({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
}) => (
  <div className="rounded-xl border border-border bg-card px-4 py-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-2xl font-semibold mt-0.5">{value}</p>
    {detail && <p className="text-xs text-muted-foreground mt-0.5">{detail}</p>}
  </div>
);

const outcomeStyles: Record<
  PadelMatchOutcome,
  { label: string; className: string }
> = {
  W: {
    label: "Won",
    className: "bg-green-600 text-white dark:bg-green-500 dark:text-green-950",
  },
  D: { label: "Draw", className: "bg-muted text-muted-foreground" },
  L: {
    label: "Lost",
    className: "bg-red-600 text-white dark:bg-red-500 dark:text-red-950",
  },
};

const FormStrip = ({ form }: { form: PadelMatchOutcome[] }) => (
  <ol className="flex flex-wrap gap-1.5">
    {form.map((outcome, index) => (
      <li
        // biome-ignore lint/suspicious/noArrayIndexKey: matches in order
        key={index}
        title={outcomeStyles[outcome].label}
        className={cn(
          "w-8 h-8 rounded-md flex items-center justify-center text-xs font-semibold",
          outcomeStyles[outcome].className,
        )}
      >
        {outcome}
      </li>
    ))}
  </ol>
);

const Highlight = ({
  basePath,
  month,
  label,
  relation,
  detail,
}: {
  basePath: string;
  month: string | null;
  label: string;
  relation: PadelPlayerRelation;
  detail: string;
}) => (
  <Link
    href={playerHref(relation.key, basePath, month)}
    className="rounded-xl border border-border bg-card px-4 py-3 hover:border-foreground/20 transition-colors"
  >
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="font-semibold mt-0.5 truncate">{relation.name}</p>
    <p className="text-xs text-muted-foreground mt-0.5">
      {pointShare(relation)} of the points {detail} · {relation.matches} matches
    </p>
  </Link>
);

const RelationTable = ({
  title,
  relations,
  basePath,
  month,
}: {
  title: string;
  relations: PadelPlayerRelation[];
  basePath: string;
  month: string | null;
}) => (
  <div className="space-y-3">
    <h2 className="font-semibold">{title}</h2>
    {relations.length === 0 ? (
      <p className="text-sm text-muted-foreground">Nobody yet.</p>
    ) : (
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="py-2 pl-3 pr-1 text-left font-medium">Player</th>
              <th className="py-2 px-1 text-right font-medium" title="Matches">
                M
              </th>
              <th className="py-2 px-1 text-right font-medium">W-D-L</th>
              <th
                className="py-2 pl-1 pr-3 text-right font-medium"
                title="Points won minus lost, per match"
              >
                +/-
              </th>
            </tr>
          </thead>
          <tbody>
            {relations.map((relation) => (
              <tr
                key={relation.key}
                className="border-b border-border last:border-0"
              >
                <td className="py-2 pl-3 pr-1 font-medium">
                  <Link
                    href={playerHref(relation.key, basePath, month)}
                    className="hover:underline underline-offset-2"
                  >
                    {relation.name}
                  </Link>
                </td>
                <td className="py-2 px-1 text-right tabular-nums text-muted-foreground">
                  {relation.matches}
                </td>
                <td className="py-2 px-1 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                  {relation.wins}-{relation.draws}-{relation.losses}
                </td>
                <td className="py-2 pl-1 pr-3 text-right tabular-nums">
                  {differencePerMatch(relation)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);
