import { router, Stack, useLocalSearchParams } from "expo-router";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Share as ShareIcon,
  Users,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ErrorState } from "@/components/ErrorState";
import { DayPicker } from "@/components/padel/DayPicker";
import { MonthPicker } from "@/components/padel/MonthPicker";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth";
import { useColors } from "@/lib/color-scheme";
import {
  addDays,
  countGamesInMonth,
  countGamesOnDay,
  currentLocalMonth,
  dayLabel,
  getGameDays,
  getGameMonths,
  getPlayersInMonth,
  getPlayersOnDay,
  isSameDay,
  monthLabel,
  percent,
  shiftMonth,
  signed,
  startOfDay,
} from "@/lib/padel";
import { usePadelPlayerSummaries, usePadelSpace } from "@/lib/queries";
import type { PadelPlayerOnDay } from "@/lib/types";
import { cn } from "@/lib/utils";

type ViewMode = "day" | "month";

export default function PadelPlayersScreen() {
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
  const insets = useSafeAreaInsets();
  const { colors } = useColors();
  const { data, error, isPending, refetch, isRefetching } =
    usePadelPlayerSummaries(spaceId);
  const { data: space } = usePadelSpace(spaceId);
  const { user } = useAuth();
  const myKey = space?.links.find((link) => link.user.id === user?.id)?.key;
  // Only hosts can share the players
  const canShare = space !== undefined && space.role !== "PLAYER";

  const [mode, setMode] = useState<ViewMode>("day");
  /** Null for today, which moves on at midnight */
  const [pickedDay, setPickedDay] = useState<Date | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);

  const gameDays = useMemo(() => getGameDays(data ?? []), [data]);
  const gameMonths = useMemo(() => getGameMonths(data ?? []), [data]);
  const hasTimeline = (data ?? []).some((p) => p.timeline !== undefined);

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
  const players = useMemo(() => {
    if (mode === "month") {
      return getPlayersInMonth(data ?? [], month);
    }
    return getPlayersOnDay(
      data ?? [],
      new Date(dayTime),
      addDays(new Date(dayTime), 1),
    );
  }, [mode, data, dayTime, month]);

  const gamesOnDay = countGamesOnDay(data ?? [], day, addDays(day, 1));
  const gamesInMonth = useMemo(
    () => countGamesInMonth(data ?? [], month),
    [data, month],
  );
  const dayButtonLabel = dayLabel(day, today);
  const monthButtonLabel = monthLabel(month);

  const selectDay = (next: Date) => {
    setPickedDay(next >= today ? null : startOfDay(next));
    setIsPickerOpen(false);
  };

  const selectMonth = (next: string) => {
    const clamped =
      next < firstMonth ? firstMonth : next > maxMonth ? maxMonth : next;
    setPickedMonth(clamped);
    setIsMonthPickerOpen(false);
  };

  const hasAnyPlayers = (data?.length ?? 0) > 0;

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            canShare && (
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Share the players"
                onPress={() =>
                  router.push({
                    pathname: "/padel/spaces/[spaceId]/share",
                    params: { spaceId },
                  })
                }
                className="active:opacity-50"
              >
                <Icon as={ShareIcon} size={21} />
              </Pressable>
            ),
        }}
      />
      <FlatList
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 20,
          paddingBottom: insets.bottom + 24,
        }}
        data={players}
        keyExtractor={(player) => player.key}
        ListHeaderComponent={
          <View className="gap-4 pb-4">
            <Text className="text-sm text-muted-foreground">
              Everyone who has played{space ? ` in ${space.name}` : ""}, by
              rating. Winning more of the points than expected against the other
              team raises the rating, and beating a stronger team counts the
              most. In a Win ELO Americano or Win ELO Mexicano, only winning,
              drawing or losing counts.
            </Text>
            {hasAnyPlayers && (
              <View className="gap-3">
                {hasTimeline && (
                  <View className="flex-row rounded-lg border border-border bg-muted/50 p-0.5">
                    <Pressable
                      accessibilityRole="tab"
                      accessibilityState={{ selected: mode === "day" }}
                      onPress={() => setMode("day")}
                      className={cn(
                        "flex-1 items-center rounded-md py-1.5",
                        mode === "day" && "bg-background",
                      )}
                    >
                      <Text
                        className={cn(
                          "text-xs font-medium",
                          mode === "day"
                            ? "text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        All time
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="tab"
                      accessibilityState={{ selected: mode === "month" }}
                      onPress={() => setMode("month")}
                      className={cn(
                        "flex-1 items-center rounded-md py-1.5",
                        mode === "month" && "bg-background",
                      )}
                    >
                      <Text
                        className={cn(
                          "text-xs font-medium",
                          mode === "month"
                            ? "text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        Monthly
                      </Text>
                    </Pressable>
                  </View>
                )}

                {mode === "day" ? (
                  <View className="gap-2">
                    <View className="flex-row items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        icon={ChevronLeft}
                        accessibilityLabel="Previous day"
                        disabled={day <= firstDay}
                        onPress={() => selectDay(addDays(day, -1))}
                      />
                      <Button
                        variant="outline"
                        icon={CalendarDays}
                        className="h-10 flex-1"
                        accessibilityLabel={`Choose a day, ${dayButtonLabel} is shown`}
                        onPress={() => setIsPickerOpen(true)}
                      >
                        {dayButtonLabel}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        icon={ChevronRight}
                        accessibilityLabel="Next day"
                        disabled={isToday}
                        onPress={() => selectDay(addDays(day, 1))}
                      />
                    </View>
                    <Text className="text-xs text-muted-foreground">
                      {gamesOnDay === 0
                        ? `No games ${isToday ? "today" : "this day"}, so no ratings changed.`
                        : `${gamesOnDay} ${gamesOnDay === 1 ? "game" : "games"} ${isToday ? "today" : "this day"}. ${
                            isToday
                              ? "The change in rating is since the start of the day."
                              : "Ratings are from the end of the day, with the change during it."
                          }`}
                    </Text>
                  </View>
                ) : (
                  <View className="gap-2">
                    <View className="flex-row items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        icon={ChevronLeft}
                        accessibilityLabel="Previous month"
                        disabled={month <= firstMonth}
                        onPress={() => selectMonth(shiftMonth(month, -1))}
                      />
                      <Button
                        variant="outline"
                        icon={CalendarDays}
                        className="h-10 flex-1"
                        accessibilityLabel={`Choose a month, ${monthButtonLabel} is shown`}
                        onPress={() => setIsMonthPickerOpen(true)}
                      >
                        {monthButtonLabel}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        icon={ChevronRight}
                        accessibilityLabel="Next month"
                        disabled={month >= maxMonth}
                        onPress={() => selectMonth(shiftMonth(month, 1))}
                      />
                    </View>
                    <Text className="text-xs text-muted-foreground">
                      {gamesInMonth === 0
                        ? `No games in ${monthButtonLabel}.`
                        : `${gamesInMonth} ${gamesInMonth === 1 ? "game" : "games"} in ${monthButtonLabel}. Stats and rating changes are for this month.`}
                    </Text>
                  </View>
                )}
              </View>
            )}
          </View>
        }
        ItemSeparatorComponent={() => <View className="h-2" />}
        renderItem={({ item, index }) => (
          <PlayerRow
            spaceId={spaceId}
            player={item}
            rank={index + 1}
            isYou={item.key === myKey}
            changeSuffix={
              mode === "month"
                ? isThisMonth
                  ? " this month"
                  : ""
                : isToday
                  ? " today"
                  : ""
            }
            month={mode === "month" ? month : undefined}
          />
        )}
        ListEmptyComponent={
          isPending ? (
            <Spinner className="py-16" />
          ) : error ? (
            <ErrorState error={error} onRetry={refetch} />
          ) : hasAnyPlayers && mode === "month" ? (
            <View className="items-center gap-1 rounded-xl border border-dashed border-border px-6 py-12">
              <Text className="text-sm text-muted-foreground">
                No games played in {monthButtonLabel}.
              </Text>
            </View>
          ) : (
            <View className="items-center gap-1 px-6 py-16">
              <Icon
                as={Users}
                size={40}
                className="mb-2 text-muted-foreground opacity-30"
              />
              <Text className="text-sm font-medium text-muted-foreground">
                No players yet
              </Text>
              <Text className="text-center text-xs leading-5 text-muted-foreground">
                Ratings and stats show up here once a match has a score.
              </Text>
            </View>
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            tintColor={colors.mutedForeground}
          />
        }
      />
      <DayPicker
        visible={isPickerOpen}
        selected={day}
        firstDay={firstDay}
        today={today}
        gameDays={gameDays}
        onSelect={selectDay}
        onClose={() => setIsPickerOpen(false)}
      />
      <MonthPicker
        visible={isMonthPickerOpen}
        selected={month}
        firstMonth={firstMonth}
        maxMonth={maxMonth}
        thisMonth={thisMonth}
        gameMonths={gameMonths}
        onSelect={selectMonth}
        onClose={() => setIsMonthPickerOpen(false)}
      />
    </>
  );
}

function PlayerRow({
  spaceId,
  player,
  rank,
  isYou,
  changeSuffix,
  month,
}: {
  spaceId: string;
  player: PadelPlayerOnDay;
  rank: number;
  isYou: boolean;
  changeSuffix: string;
  month?: string;
}) {
  const { change } = player;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/padel/spaces/[spaceId]/players/[playerKey]",
          params: month
            ? { spaceId, playerKey: player.key, month }
            : { spaceId, playerKey: player.key },
        })
      }
      className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 active:bg-accent"
    >
      <Text
        className="w-6 text-right text-sm text-muted-foreground"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {rank}
      </Text>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text className="shrink text-base font-medium" numberOfLines={1}>
            {player.name}
          </Text>
          {isYou && (
            <Text className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              You
            </Text>
          )}
        </View>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {player.matches} {player.matches === 1 ? "match" : "matches"} ·{" "}
          {percent(player.wins, player.matches)} won
          {player.gamesWon > 0
            ? ` · ${player.gamesWon} ${player.gamesWon === 1 ? "game" : "games"} won`
            : ""}
        </Text>
      </View>
      <View className="items-end">
        <Text
          className="text-lg font-semibold"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {player.rating}
        </Text>
        {change !== null && (
          <Text
            className={cn(
              "text-xs",
              change > 0
                ? "text-green-700 dark:text-green-400"
                : change < 0
                  ? "text-red-700 dark:text-red-400"
                  : "text-muted-foreground",
            )}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {signed(change)}
            {changeSuffix}
          </Text>
        )}
      </View>
      <Icon as={ChevronRight} size={16} className="text-muted-foreground" />
    </Pressable>
  );
}
